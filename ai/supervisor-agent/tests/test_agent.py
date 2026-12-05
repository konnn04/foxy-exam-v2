import hashlib
import hmac
import json

import httpx
import numpy as np
import pytest

from agent.clients import AI, AttemptInfo, Core, best_similarity
from agent.config import Config
from agent.frames import Throttle, annotate_boxes, to_jpeg
from agent.pipeline import Pipeline
from agent.rules import IdentityRule, MultiPersonRule, ObjectRule, PhoneDriftRule, Presence
from agent.settings import AgentSettings
from agent.signing import SIGNATURE, TIMESTAMP, sign
from agent.supervisor import classify, watched_room

CFG = Config(
    livekit_url="ws://lk", api_key="k", api_secret="s", core_url="http://core", internal_secret="internal",
    record_url="http://rec", face_url="http://face", object_url="http://obj", ai_token="tok",
)


def info(**o) -> AttemptInfo:
    base = dict(attempt_id=7, exam_id=2, user_id=3, org_id=4, running=True, ai_objects=True, ai_identity=True, extra_camera_objects=True, has_reference=True)
    return AttemptInfo(**{**base, **o})


# ---------------------------------------------------------------- pure rules

def test_an_object_must_appear_in_two_of_three_frames_and_then_is_quiet_for_a_minute():
    r = ObjectRule(cooldown=60)
    assert r.update({"cell phone"}, 0) == []
    assert r.update(set(), 1) == []
    assert r.update({"cell phone"}, 2) == ["cell phone"]
    assert r.update({"cell phone"}, 3) == [] and r.update({"cell phone"}, 4) == []
    assert r.update({"cell phone"}, 70) == ["cell phone"], "still there after the cooldown: reported again"


def test_two_different_objects_are_judged_separately():
    r = ObjectRule()
    r.update({"book"}, 0)
    assert r.update({"book", "cell phone"}, 1) == ["book"]
    assert r.update({"cell phone"}, 2) == ["cell phone"]


def test_a_different_face_must_persist_and_unknown_frames_are_ignored():
    r = IdentityRule(threshold=0.35, cooldown=120)
    assert [r.update(0.1, t) for t in (0, 1)] == [False, False]
    assert r.update(None, 2) is False  # no face / several faces: nothing to judge, nothing counted
    assert r.update(0.9, 3) is False  # the right person again
    assert r.update(0.1, 4) is True  # 3 of the last 5 single-face frames were someone else


def test_the_throttle_passes_one_frame_per_second_whatever_the_video_rate():
    t = Throttle(1.0)
    passed = [t.allow(i * 0.033) for i in range(100)]  # 30 fps video for 3.3 s
    assert sum(passed) == 4  # frames at 0, ~1, ~2, ~3 s


def test_frames_become_small_jpegs():
    rgb = np.zeros((1080, 1920, 3), dtype=np.uint8)
    jpeg = to_jpeg(rgb)
    assert jpeg[:2] == b"\xff\xd8" and len(jpeg) < 20_000


def test_only_candidate_cameras_and_the_phone_room_are_watched():
    assert classify("exam-2", "attempt-7") == ("a7", "camera", ("attempt", 7))
    assert classify("cam2-3-2", "phone") == ("p3-2", "phone", ("phone", 3, 2))
    assert classify("exam-2", "proctor-1") is None
    assert classify("cam2-3-2", "attempt-7") is None
    assert classify("lobby-3-2", "phone") is None
    assert watched_room("exam-2") and watched_room("cam2-3-2") and not watched_room("random")


# ---------------------------------------------------------------- signing + clients

def test_signing_matches_the_scheme_of_the_go_and_php_sides():
    h = sign("internal", b'{"a":1}', now=1_700_000_000)
    expect = hmac.new(b"internal", b'1700000000.{"a":1}', hashlib.sha256).hexdigest()
    assert h == {TIMESTAMP: "1700000000", SIGNATURE: expect}


@pytest.mark.asyncio
async def test_core_calls_are_signed_and_violations_carry_their_evidence():
    seen: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        if req.url.path.endswith("/events/bulk"):
            return httpx.Response(200, json={"ok": True})
        return httpx.Response(404)

    core = Core(CFG, httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    assert await core.violation(info(), "PROHIBITED_DEVICE", "HIGH", {"message": "x"}, "ev1", 1_700_000_000.0) is True
    req = seen[0]
    assert req.headers[TIMESTAMP] and req.headers[SIGNATURE]
    body = json.loads(req.content)
    item = body["violations"][0]
    assert item["attempt_id"] == 7 and item["violation_type"] == "PROHIBITED_DEVICE" and item["evidence_id"] == "ev1"
    assert item["client_event_id"].startswith("agent:7:PROHIBITED_DEVICE:")
    # the signature covers the exact body that was sent
    assert req.headers[SIGNATURE] == hmac.new(b"internal", req.headers[TIMESTAMP].encode() + b"." + req.content, hashlib.sha256).hexdigest()


# ---------------------------------------------------------------- the pipeline

class FakeCore:
    def __init__(self):
        self.violations: list[tuple] = []
        self.locks: list[tuple] = []
        self.uploads = 0
        self.embeddings: list[np.ndarray] = []

    async def face_reference(self, attempt_id):
        return b"reference-photo"

    async def face_embeddings(self, attempt_id):
        return list(self.embeddings)

    async def upload_evidence(self, inf, jpeg):
        self.uploads += 1
        return f"ev{self.uploads}"

    async def violation(self, inf, vtype, severity, details, evidence_id, now):
        self.violations.append((vtype, severity, details, evidence_id))
        return True

    async def object_lock(self, inf, locked, labels, source):
        self.locks.append((locked, labels, source))
        return True


class FakeAI:
    def __init__(self):
        self.labels: dict[str, float] = {}
        self.objects: list[dict] = []
        self.embeddings: list[tuple[int, np.ndarray | None]] = []
        self.calls = {"prohibited": 0, "embedding": 0}

    async def detect(self, jpeg, labels=()):
        self.calls["prohibited"] += 1
        found = {k: v for k, v in self.labels.items() if not labels or k in labels}
        return found, list(self.objects)

    async def prohibited(self, jpeg, labels=()):
        found, _ = await self.detect(jpeg, labels)
        return found

    async def embedding(self, jpeg):
        self.calls["embedding"] += 1
        return self.embeddings.pop(0) if self.embeddings else (1, np.asarray([1.0, 0.0]))


EVERY_FRAME = AgentSettings(face_fps=1.0, object_fps=1.0, phone_fps=1.0)  # these tests feed one frame per second


def pipeline(settings: AgentSettings = EVERY_FRAME, **o):
    core, ai = FakeCore(), FakeAI()
    clock = [0.0]
    p = Pipeline(core, ai, clock=lambda: clock[0], settings=lambda: settings)  # type: ignore[arg-type]
    inf = info(**o)

    async def resolve():
        return inf

    async def run(source="camera", n=1, key="a7", step=1.0):
        out = []
        for _ in range(n):
            out += await p.process(key, source, b"jpeg", resolve)
            clock[0] += step
        return out

    return p, core, ai, run, inf


@pytest.mark.asyncio
async def test_a_phone_in_view_for_two_seconds_becomes_a_violation_with_a_picture():
    p, core, ai, run, _ = pipeline()
    ai.labels = {"cell phone": 0.8}
    assert await run(n=1) == []
    assert await run(n=1) == ["PROHIBITED_DEVICE"]
    vtype, severity, details, evidence = core.violations[0]
    assert (vtype, severity, evidence) == ("PROHIBITED_DEVICE", "HIGH", "ev1")
    assert details["evidence"] == {"camera": "ev1"} and details["labels"] == ["cell phone"] and details["source"] == "agent:objects"


@pytest.mark.asyncio
async def test_only_the_exams_own_prohibited_classes_are_reported():
    p, core, ai, run, _ = pipeline(prohibited_labels=("book",))
    ai.labels = {"cell phone": 0.9}
    await run(n=4)
    assert core.violations == [], "a phone is allowed in an exam that only prohibits books"

    p2, core2, ai2, run2, _ = pipeline(prohibited_labels=("book",))
    ai2.labels = {"cell phone": 0.9, "book": 0.8}
    await run2(n=2)
    assert [v[2]["labels"] for v in core2.violations] == [["book"]]


@pytest.mark.asyncio
async def test_the_phone_camera_is_checked_for_objects_only_when_the_exam_asks_for_it():
    p, core, ai, run, _ = pipeline(extra_camera_objects=False)
    ai.labels = {"book": 0.9}
    await run(source="phone", n=4, key="p3-2")
    assert core.violations == [] and ai.calls["prohibited"] == 0

    p2, core2, ai2, run2, _ = pipeline(extra_camera_objects=True)
    ai2.labels = {"book": 0.9}
    await run2(source="phone", n=2, key="p3-2")
    assert core2.violations[0][2]["evidence"] == {"phone": "ev1"} and core2.violations[0][2]["source"] == "agent:objects:phone"
    assert ai2.calls["embedding"] == 0, "identity is only judged on the candidate's own camera"


@pytest.mark.asyncio
async def test_another_person_in_front_of_the_camera_raises_face_mismatch():
    p, core, ai, run, _ = pipeline(ai_objects=False)
    # the reference embedding first, then frames showing someone else
    ai.embeddings = [(1, np.asarray([1.0, 0.0]))] + [(1, np.asarray([0.0, 1.0]))] * 5
    out = await run(n=3)
    assert out == ["FACE_MISMATCH"]
    assert core.violations[0][2]["similarity"] == 0.0


@pytest.mark.asyncio
async def test_the_same_person_and_frames_without_a_single_face_raise_nothing():
    p, core, ai, run, _ = pipeline(ai_objects=False)
    ai.embeddings = [(1, np.asarray([1.0, 0.0])), (1, np.asarray([0.99, 0.05])), (0, None), (2, np.asarray([0.0, 1.0])), (1, np.asarray([1.0, 0.0]))]
    assert await run(n=4) == []


@pytest.mark.asyncio
async def test_a_face_close_to_any_enrolled_angle_is_the_same_person():
    p, core, ai, run, _ = pipeline(ai_objects=False)
    # the frontal photo plus a turned-head angle from the phone enrolment
    core.embeddings = [np.asarray([0.0, 1.0])]
    ai.embeddings = [(1, np.asarray([1.0, 0.0]))] + [(1, np.asarray([0.1, 1.0]))] * 5
    assert await run(n=5) == []


@pytest.mark.asyncio
async def test_a_stranger_is_far_from_every_angle():
    p, core, ai, run, _ = pipeline(ai_objects=False)
    core.embeddings = [np.asarray([0.0, 1.0]), np.asarray([0.7, 0.7])]
    ai.embeddings = [(1, np.asarray([1.0, 0.0]))] + [(1, np.asarray([-1.0, -0.2]))] * 5
    assert await run(n=3) == ["FACE_MISMATCH"]


def test_references_of_another_face_model_are_skipped():
    refs = [np.asarray([1.0, 0.0, 0.0]), np.asarray([1.0, 0.0])]
    assert best_similarity(refs, np.asarray([1.0, 0.0])) == pytest.approx(1.0)
    assert best_similarity([np.asarray([1.0, 0.0, 0.0])], np.asarray([1.0, 0.0])) is None


@pytest.mark.asyncio
async def test_the_core_returns_the_enrolled_angles_or_nothing():
    def handler(req: httpx.Request) -> httpx.Response:
        assert req.headers[SIGNATURE]
        if req.url.path.endswith("/7/face-embeddings"):
            return httpx.Response(200, json={"embeddings": [[1.0, 0.0], [0.0, 1.0]], "count": 2})
        return httpx.Response(404, json={"message": "no embeddings"})

    core = Core(CFG, httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    got = await core.face_embeddings(7)
    assert [e.tolist() for e in got] == [[1.0, 0.0], [0.0, 1.0]]
    assert await core.face_embeddings(8) == []


@pytest.mark.asyncio
async def test_a_finished_attempt_is_forgotten_and_nothing_is_analysed():
    p, core, ai, run, inf = pipeline()
    ai.labels = {"cell phone": 0.8}
    await run(n=1)
    inf.running = False
    p.states["a7"].info_at = float("-inf")  # force the core to be asked again
    assert await run(n=3) == []
    assert "a7" not in p.states


@pytest.mark.asyncio
async def test_without_an_enrolled_reference_identity_is_not_judged():
    p, core, ai, run, _ = pipeline(ai_objects=False, has_reference=False)
    await run(n=5)
    assert ai.calls["embedding"] == 0 and core.violations == []


@pytest.mark.asyncio
async def test_multi_stream_evidence_bundling_and_bounding_box_annotation():
    p, core, ai, run, inf = pipeline()
    rgb = np.zeros((240, 320, 3), dtype=np.uint8)
    valid_jpeg = to_jpeg(rgb)
    # Record companion screen & phone frames first
    p.record_frame(inf.attempt_id, "screen", valid_jpeg, 0.0)
    p.record_frame(inf.attempt_id, "phone", valid_jpeg, 0.0)

    ai.labels = {"cell phone": 0.91}
    ai.objects = [{"label": "cell phone", "score": 0.91, "bbox": [10, 15, 80, 120]}]

    await p.process("a7", "camera", valid_jpeg, lambda: __import__("asyncio").sleep(0, result=inf))
    p.clock = lambda: 1.0  # type: ignore[assignment]
    out = await p.process("a7", "camera", valid_jpeg, lambda: __import__("asyncio").sleep(0, result=inf))
    assert out == ["PROHIBITED_DEVICE"]
    vtype, severity, details, _ = core.violations[0]
    assert vtype == "PROHIBITED_DEVICE"
    assert set(details["evidence"].keys()) == {"camera", "screen", "phone"}
    assert details["bboxes"] == [[10, 15, 80, 120]]


@pytest.mark.asyncio
async def test_phone_camera_detects_multiple_people_and_angle_drift():
    p, core, ai, run, _ = pipeline(ai_identity=False)
    # 2 persons and 1 laptop on phone cam for 2 frames -> MULTIPLE_PEOPLE
    ai.objects = [
        {"label": "person", "score": 0.9, "bbox": [10, 10, 50, 90]},
        {"label": "person", "score": 0.85, "bbox": [60, 10, 100, 90]},
        {"label": "laptop", "score": 0.88, "bbox": [120, 40, 200, 110]},
    ]
    assert await run(source="phone", key="p3-2", n=2) == ["MULTIPLE_PEOPLE"]
    assert core.violations[0][0] == "MULTIPLE_PEOPLE"
    assert core.violations[0][2]["person_count"] == 2

    # Now phone camera loses sight of laptop for 4 of 5 frames -> PHONE_ORIENTATION_INVALID
    core.violations.clear()
    ai.objects = [{"label": "person", "score": 0.9, "bbox": [10, 10, 50, 90]}]
    assert await run(source="phone", key="p3-2", n=4) == ["PHONE_ORIENTATION_INVALID"]
    assert core.violations[0][0] == "PHONE_ORIENTATION_INVALID"


@pytest.mark.asyncio
async def test_main_camera_counts_people_by_body_not_face():
    p, core, ai, run, _ = pipeline(ai_identity=False)
    ai.objects = [
        {"label": "person", "score": 0.9, "bbox": [10, 10, 50, 90]},
        {"label": "person", "score": 0.7, "bbox": [60, 10, 100, 90]},
    ]
    assert await run(n=2) == ["MULTIPLE_PEOPLE"]
    details = core.violations[0][2]
    assert details["person_count"] == 2 and details["source"] == "agent:objects" and len(details["bboxes"]) == 2


@pytest.mark.asyncio
async def test_people_are_counted_even_when_no_prohibited_object_is_watched():
    p, core, ai, run, _ = pipeline(ai_identity=False, ai_objects=False, extra_camera_objects=False, people_camera=True, people_phone=True)
    ai.labels = {"cell phone": 0.9}
    ai.objects = [
        {"label": "person", "score": 0.9, "bbox": [10, 10, 50, 90]},
        {"label": "person", "score": 0.8, "bbox": [60, 10, 100, 90]},
        {"label": "cell phone", "score": 0.9, "bbox": [5, 5, 20, 20]},
    ]
    assert await run(n=2) == ["MULTIPLE_PEOPLE"]
    assert await run(source="phone", key="p9", n=2) == ["MULTIPLE_PEOPLE"]
    assert [v[0] for v in core.violations] == ["MULTIPLE_PEOPLE", "MULTIPLE_PEOPLE"]
    assert core.locks == []  # prohibited objects are not watched on this exam: no PROHIBITED_DEVICE, no lock


def test_annotate_boxes_draws_onto_jpeg():
    rgb = np.zeros((120, 160, 3), dtype=np.uint8)
    raw = to_jpeg(rgb)
    out = annotate_boxes(raw, [{"label": "cell phone", "score": 0.88, "bbox": [10, 10, 60, 80]}])
    assert out[:2] == b"\xff\xd8" and out != raw


# ---------------------------------------------------------------- the HTTP shell

def _signed_webhook(body: str) -> dict[str, str]:
    from livekit import api

    sha = __import__("base64").b64encode(hashlib.sha256(body.encode()).digest()).decode()
    token = api.AccessToken(CFG.api_key, CFG.api_secret).with_grants(api.VideoGrants()).with_sha256(sha).to_jwt()
    return {"Authorization": token}


def test_health_and_webhook_authentication():
    from fastapi.testclient import TestClient

    from agent.main import create_app

    c = TestClient(create_app(CFG))  # no lifespan: nothing connects to LiveKit in a test
    assert c.get("/health").json()["ok"] is True

    body = json.dumps({"event": "room_started", "room": {"name": "exam-2"}})
    assert c.post("/webhook", content=body, headers={"Authorization": "nope"}).status_code == 401
    assert c.post("/webhook", content=body, headers=_signed_webhook(body)).status_code == 200
    tampered = body.replace("exam-2", "exam-3")
    assert c.post("/webhook", content=tampered, headers=_signed_webhook(body)).status_code == 401


def test_the_core_wakes_the_agent_with_the_shared_token():
    from fastapi.testclient import TestClient

    from agent.main import create_app

    c = TestClient(create_app(CFG))
    body = {"exam_id": 2, "user_id": 3, "attempt_id": 7, "phone": True}
    assert c.post("/v1/watch", json=body).status_code == 401
    assert c.post("/v1/watch", json=body, headers={"X-AI-Token": "wrong"}).status_code == 401
    assert c.post("/v1/watch", json={"user_id": 3}, headers={"X-AI-Token": "tok"}).status_code == 422
    r = c.post("/v1/watch", json=body, headers={"X-AI-Token": "tok"})
    assert r.status_code == 200 and r.json()["rooms"] == ["exam-2", "cam2-3-2"]
    assert c.post("/v1/watch", json={"exam_id": 2, "user_id": 3}, headers={"X-AI-Token": "tok"}).json()["rooms"] == ["exam-2"]


# ---------------------------------------------------------------- the paper lock while an object is in view

def test_presence_locks_after_two_of_three_frames_and_unlocks_after_three_clear_frames():
    p = Presence()
    assert p.update({"cell phone"}, 0) is None
    assert p.update(set(), 1) is None
    assert p.update({"cell phone"}, 2) == "lock" and p.labels == {"cell phone"}
    assert p.update(set(), 3) is None and p.update({"cell phone"}, 4) is None, "one empty frame is a glitch, not the object leaving"
    assert [p.update(set(), t) for t in (5, 6)] == [None, None]
    assert p.update(set(), 7) == "unlock" and not p.present
    assert p.update({"cell phone"}, 8) is None, "a new episode needs the same evidence again"


def test_presence_refreshes_while_the_object_stays_and_adds_new_labels():
    p = Presence(refresh=15)
    p.update({"book"}, 0)
    assert p.update({"book"}, 1) == "lock"
    assert [p.update({"book"}, t) for t in range(2, 16)] == [None] * 14
    assert p.update({"book"}, 16) == "refresh"
    assert p.update({"book", "cell phone"}, 17) == "lock" and p.labels == {"book", "cell phone"}
    assert p.update({"book"}, 18) is None


def test_presence_unlocks_on_time_when_frames_are_sparse_and_goes_stale_without_frames():
    p = Presence(clear_seconds=5, silence=10)
    p.update({"book"}, 0)
    p.update({"book"}, 5)
    assert p.present
    assert p.update(set(), 10) == "unlock", "frames 5 s apart: the first empty one after 5 s clears the lock"

    q = Presence(silence=10)
    q.update({"book"}, 0)
    q.update({"book"}, 1)
    assert not q.stale(9) and q.stale(11)


@pytest.mark.asyncio
async def test_the_paper_is_locked_while_the_object_stays_and_the_violation_is_raised_once():
    p, core, ai, run, _ = pipeline(ai_identity=False)
    ai.labels = {"cell phone": 0.8}
    assert await run(n=2) == ["PROHIBITED_DEVICE"]
    assert core.locks == [(True, ["cell phone"], "camera")]

    await run(n=15)
    assert core.locks[-1] == (True, ["cell phone"], "camera") and len(core.locks) == 2, "re-sent once after 15 s"
    assert len(core.violations) == 1, "one violation per episode, the cooldown is unchanged"

    ai.labels = {}
    await run(n=2)
    assert len(core.locks) == 2
    await run(n=1)
    assert core.locks[-1] == (False, [], "camera")


@pytest.mark.asyncio
async def test_the_phone_camera_locks_on_its_own():
    p, core, ai, run, _ = pipeline(ai_identity=False)
    ai.labels = {"book": 0.9}
    await run(source="phone", key="p3-2", n=2)
    assert core.locks == [(True, ["book"], "phone")]
    ai.labels = {}
    await run(source="camera", key="a7", n=3)
    assert core.locks == [(True, ["book"], "phone")], "an empty candidate camera does not unlock the phone's lock"
    await run(source="phone", key="p3-2", n=3)
    assert core.locks[-1] == (False, [], "phone")


@pytest.mark.asyncio
async def test_no_lock_call_when_the_exam_turns_the_lock_off():
    p, core, ai, run, _ = pipeline(ai_identity=False, object_lock=False)
    ai.labels = {"cell phone": 0.8}
    assert await run(n=3) == ["PROHIBITED_DEVICE"]
    assert core.locks == []


@pytest.mark.asyncio
async def test_the_lock_is_released_when_the_attempt_ends_or_the_camera_goes_silent():
    p, core, ai, run, inf = pipeline(ai_identity=False)
    ai.labels = {"cell phone": 0.8}
    await run(n=2)
    inf.running = False
    p.states["a7"].info_at = float("-inf")
    await run(n=1)
    assert core.locks[-1] == (False, [], "camera") and "a7" not in p.states

    p2, core2, ai2, run2, _ = pipeline(ai_identity=False)
    ai2.labels = {"book": 0.8}
    await run2(source="phone", key="p3-2", n=2)
    await p2.sweep()
    assert len(core2.locks) == 1, "frames still fresh"
    p2.clock = lambda: 100.0  # type: ignore[assignment]
    await p2.sweep()
    assert core2.locks[-1] == (False, [], "phone")
    await p2.sweep()
    assert len(core2.locks) == 2, "unlocked once"


@pytest.mark.asyncio
async def test_a_failing_lock_call_does_not_stop_the_analysis():
    p, core, ai, run, _ = pipeline(ai_identity=False)

    async def boom(*a):
        raise httpx.ConnectError("core down")

    core.object_lock = boom  # type: ignore[assignment]
    ai.labels = {"cell phone": 0.8}
    assert await run(n=2) == ["PROHIBITED_DEVICE"]


@pytest.mark.asyncio
async def test_the_lock_call_is_signed_and_carries_the_labels():
    seen: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(200, json={"ok": True, "sent": True})

    core = Core(CFG, httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    assert await core.object_lock(info(), True, ["cell phone"], "phone") is True
    req = seen[0]
    assert req.url.path == "/api/internal/v1/agent/attempts/7/object-lock"
    assert json.loads(req.content) == {"locked": True, "labels": ["cell phone"], "source": "phone"}
    assert req.headers[SIGNATURE] == hmac.new(b"internal", req.headers[TIMESTAMP].encode() + b"." + req.content, hashlib.sha256).hexdigest()


def test_the_lock_option_defaults_on_for_an_older_core():
    base = {"attempt_id": 1, "exam_id": 2, "user_id": 3, "config": {"ai_objects": True}}
    assert AttemptInfo.parse(base).object_lock is True
    assert AttemptInfo.parse({**base, "config": {"ai_objects": True, "ai_object_lock": False}}).object_lock is False
