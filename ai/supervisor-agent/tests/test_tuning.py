import httpx
import numpy as np
import pytest

from agent.clients import AI, Core
from agent.pipeline import Pipeline
from agent.settings import AgentSettings, SettingsStore
from agent.signing import SIGNATURE
from tests.test_agent import CFG, FakeAI, FakeCore, info


def feed(settings: AgentSettings, step: float, seconds: float, **o):
    core, ai = FakeCore(), FakeAI()
    clock = [0.0]
    p = Pipeline(core, ai, clock=lambda: clock[0], settings=lambda: settings)  # type: ignore[arg-type]
    inf = info(**o)

    async def resolve():
        return inf

    async def run():
        out = []
        while clock[0] < seconds - 1e-9:
            out += await p.process("a7", "camera", b"jpeg", resolve)
            clock[0] += step
        return out

    return core, ai, run


@pytest.mark.asyncio
async def test_each_check_runs_at_its_own_rate():
    # frames every 0.5 s for 10 s: objects at 2 fps see all 20, faces at 0.5 fps only 5 (+1 embedding of the reference)
    core, ai, run = feed(AgentSettings(face_fps=0.5, object_fps=2.0), step=0.5, seconds=10)
    await run()
    assert ai.calls["prohibited"] == 20
    assert ai.calls["embedding"] == 5 + 1


@pytest.mark.asyncio
async def test_the_defaults_check_objects_every_second_and_faces_every_two():
    s = AgentSettings()
    assert (s.face_fps, s.object_fps, s.camera_fps) == (0.5, 1.0, 1.0)
    core, ai, run = feed(s, step=1.0, seconds=10)
    await run()
    assert ai.calls["prohibited"] == 10 and ai.calls["embedding"] == 5 + 1


@pytest.mark.asyncio
async def test_sampling_jitter_does_not_skip_a_due_check():
    # 1 fps sampling that arrives a little early now and then must still run the 1 fps object check every time
    core, ai = FakeCore(), FakeAI()
    times = iter([0.0, 0.97, 1.99, 2.95, 3.96])
    p = Pipeline(core, ai, clock=lambda: next(times), settings=lambda: AgentSettings(face_fps=0.2, object_fps=1.0))  # type: ignore[arg-type]
    inf = info(ai_identity=False)

    async def resolve():
        return inf

    for _ in range(5):
        await p.process("a7", "camera", b"jpeg", resolve)
    assert ai.calls["prohibited"] == 5


@pytest.mark.asyncio
async def test_the_tuned_windows_and_cooldowns_drive_the_rules():
    core, ai, run = feed(AgentSettings(object_fps=1.0, device_window=1, device_need=1, device_cooldown=30), step=1.0, seconds=40, ai_identity=False)
    ai.labels = {"cell phone": 0.9}
    out = await run()
    assert out == ["PROHIBITED_DEVICE", "PROHIBITED_DEVICE"], "first frame, then again after 30 s"

    core, ai, run = feed(AgentSettings(face_fps=1.0, face_window=2, face_need=2, face_match_threshold=0.8), step=1.0, seconds=2, ai_objects=False)
    ai.embeddings = [(1, np.asarray([1.0, 0.0]))] + [(1, np.asarray([0.7, 0.7]))] * 2  # cosine 0.71: same person at 0.35, not at 0.8
    assert await run() == ["FACE_MISMATCH"]
    assert core.violations[0][2]["threshold"] == 0.8


def test_settings_are_clamped_and_need_never_exceeds_the_window():
    s = AgentSettings().merged({"face_fps": 50, "object_fps": "0.01", "device_window": 2, "device_need": 9, "object_min_score": "x", "bogus": 1, "object_model": " yolov8n "})
    assert s.face_fps == 5 and s.object_fps == 0.2
    assert s.device_window == 2 and s.device_need == 2
    assert s.object_min_score == 0.5 and s.object_model == "yolov8n"
    assert isinstance(s.device_window, int)


def test_env_defaults(monkeypatch):
    monkeypatch.setenv("AGENT_FPS", "2")
    monkeypatch.setenv("AGENT_FACE_FPS", "0.25")
    s = AgentSettings.from_env()
    assert s.object_fps == 2 and s.face_fps == 0.25 and s.phone_fps == 1.0


@pytest.mark.asyncio
async def test_the_store_refreshes_from_the_core_and_keeps_the_last_good_settings():
    now = [0.0]
    answers: list = [RuntimeError("down"), {"face_fps": 2, "object_min_score": 0.7}, httpx.ConnectError("refused")]

    async def fetch():
        a = answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return a

    base = AgentSettings(object_fps=3)
    store = SettingsStore(base, fetch, ttl=60, clock=lambda: now[0])
    assert (await store.refresh()) == base and store.source == "env", "core unreachable at start: the env settings"

    now[0] = 10
    assert (await store.refresh()) == base and len(answers) == 2, "within the ttl the core is not asked again"

    now[0] = 61
    s = await store.refresh()
    assert store.source == "core" and s.face_fps == 2 and s.object_min_score == 0.7 and s.object_fps == 3
    assert store() is s

    now[0] = 130
    assert (await store.refresh()) is s and store.source == "core", "the core went away: the last good answer stays"


@pytest.mark.asyncio
async def test_the_core_config_call_is_signed():
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(200, json={"face_fps": 1.5})

    core = Core(CFG, httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    assert await core.agent_config() == {"face_fps": 1.5}
    assert seen[0].url.path == "/api/internal/v1/agent/config" and seen[0].headers[SIGNATURE]


@pytest.mark.asyncio
async def test_detect_sends_the_tuned_score_and_model_and_falls_back_when_the_model_is_missing():
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(dict(req.url.params))
        if req.url.params.get("model") == "yolov8n":
            return httpx.Response(422, json={"detail": "not installed"})
        return httpx.Response(200, json={"objects": [{"label": "book", "score": 0.8, "bbox": [0, 0, 1, 1]}], "prohibited": ["book"]})

    settings = AgentSettings(object_min_score=0.65, object_model="yolov8n")
    ai = AI(CFG, httpx.AsyncClient(transport=httpx.MockTransport(handler)), settings=lambda: settings)
    best, objects = await ai.detect(b"jpeg")
    assert best == {"book": 0.8}
    assert seen == [{"min_score": "0.65", "model": "yolov8n"}, {"min_score": "0.65"}]
    await ai.detect(b"jpeg")
    assert seen[-1] == {"min_score": "0.65"}, "a refused model is not asked for on every frame"
