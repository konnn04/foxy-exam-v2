from __future__ import annotations

import logging

import time
from dataclasses import dataclass, field
from typing import Awaitable, Callable

import numpy as np

from .clients import AI, AttemptInfo, Core, best_similarity
from .frames import Throttle, annotate_boxes
from .rules import IdentityRule, MultiPersonRule, ObjectRule, PhoneDriftRule, Presence
from .settings import AgentSettings

INFO_TTL = 30.0  # how long the attempt's config is trusted before the core is asked again
log = logging.getLogger("agent")
FRAME_STALE_SEC = 15.0  # maximum age for bundling companion stream frames (camera / phone / screen)
SCREEN_LABELS = {"laptop", "tv", "monitor"}
GATE_SLACK = 0.15  # a check due "now" still runs when its frame arrives up to 15% of a gap early

Resolve = Callable[[], Awaitable["AttemptInfo | None"]]


@dataclass
class State:
    info: AttemptInfo | None = None
    info_at: float = float("-inf")
    objects: ObjectRule = field(default_factory=ObjectRule)
    identity: IdentityRule = field(default_factory=IdentityRule)
    multi_person: MultiPersonRule = field(default_factory=MultiPersonRule)
    phone_drift: PhoneDriftRule = field(default_factory=PhoneDriftRule)
    presence: Presence = field(default_factory=Presence)
    source: str = "camera"
    references: list[np.ndarray] | None = None
    reference_tried: bool = False
    rules_sig: tuple | None = None
    face_gate: Throttle = field(default_factory=lambda: Throttle(1.0, slack=GATE_SLACK))
    object_gate: Throttle = field(default_factory=lambda: Throttle(1.0, slack=GATE_SLACK))


class Pipeline:
    """One frame in, violations out. The same code serves the candidate's camera and the phone camera (`source`).
    Frames arrive at the fastest rate any check needs; each check (faces, objects) runs only when its own rate allows."""

    def __init__(self, core: Core, ai: AI, clock: Callable[[], float] = time.time, settings: Callable[[], AgentSettings] = AgentSettings):
        self.core, self.ai, self.clock, self.settings = core, ai, clock, settings
        self.states: dict[str, State] = {}
        # latest frames per attempt_id -> {"camera": (jpeg, ts), "phone": (jpeg, ts), "screen": (jpeg, ts)}
        self.latest_frames: dict[int, dict[str, tuple[bytes, float]]] = {}

    async def _info(self, key: str, st: State, resolve: Resolve, now: float) -> AttemptInfo | None:
        if now - st.info_at > INFO_TTL:
            first = st.info_at == 0
            st.info, st.info_at = await resolve(), now
            if first:
                i = st.info
                if i is None:
                    log.warning("%s: the core gave no attempt info (wrong CORE_URL / RT_INTERNAL_SECRET, or unknown attempt)", key)
                else:
                    log.info(
                        "%s: attempt %s running=%s ai_identity=%s (reference=%s) ai_objects=%s phone_objects=%s people=%s/%s",
                        key, i.attempt_id, i.running, i.ai_identity, i.has_reference, i.ai_objects, i.extra_camera_objects,
                        i.people_camera, i.people_phone,
                    )
                    if i.running and not (i.ai_identity or i.ai_objects or i.extra_camera_objects or i.people_camera or i.people_phone):
                        log.info("%s: the exam turns on no AI check, frames are not analysed", key)
        return st.info

    async def _references(self, st: State, info: AttemptInfo) -> list[np.ndarray] | None:
        """The reference photo embedded now (same model as the live frames) plus the stored angles of a phone enrolment."""
        if st.references is None and not st.reference_tried and info.has_reference:
            st.reference_tried = True
            refs: list[np.ndarray] = []
            photo = await self.core.face_reference(info.attempt_id)
            if photo:
                count, emb = await self.ai.embedding(photo)
                if count >= 1 and emb is not None:
                    refs.append(emb)
            if hasattr(self.core, "face_embeddings"):
                refs += await self.core.face_embeddings(info.attempt_id)
            st.references = refs or None
        return st.references

    @staticmethod
    def _sync_rules(st: State, s: AgentSettings) -> None:
        """(Re)builds the rule windows when the tuned windows, cooldowns or threshold change."""
        sig = (s.device_window, s.device_need, s.device_cooldown, s.face_window, s.face_need, s.face_cooldown,
               s.face_match_threshold, s.people_window, s.people_need, s.people_cooldown)
        if st.rules_sig == sig:
            return
        st.objects = ObjectRule(cooldown=s.device_cooldown, size=s.device_window, need=s.device_need)
        st.identity = IdentityRule(threshold=s.face_match_threshold, cooldown=s.face_cooldown, size=s.face_window, need=s.face_need)
        st.multi_person = MultiPersonRule(cooldown=s.people_cooldown, size=s.people_window, need=s.people_need)
        st.rules_sig = sig

    def record_frame(self, attempt_id: int, stream_key: str, jpeg: bytes, now: float | None = None) -> None:
        """Caches the latest frame for a stream (`camera`, `phone`, `screen`) to bundle multi-angle evidence."""
        t = self.clock() if now is None else now
        self.latest_frames.setdefault(attempt_id, {})[stream_key] = (jpeg, t)

    async def _detect_objects(self, jpeg: bytes, labels: tuple[str, ...]) -> tuple[dict[str, float], list[dict]]:
        if hasattr(self.ai, "detect"):
            return await self.ai.detect(jpeg, labels)
        found = await self.ai.prohibited(jpeg, labels)
        return found, []

    async def process(self, key: str, source: str, jpeg: bytes, resolve: Resolve) -> list[str]:
        """`source` is "camera" (the candidate's computer) or "phone". Returns the violation types raised for this frame."""
        now = self.clock()
        st = self.states.setdefault(key, State())
        info = await self._info(key, st, resolve, now)
        if info is None or not info.running:
            if st.info is not None:
                self.latest_frames.pop(st.info.attempt_id, None)
                if st.presence.present:
                    await self._lock(st.info, False, [], source)
            self.states.pop(key, None)  # the attempt is over (or unknown): forget it
            return []
        st.source = source

        evidence_key = "phone" if source == "phone" else "camera"
        self.record_frame(info.attempt_id, evidence_key, jpeg, now)

        s = self.settings()
        self._sync_rules(st, s)
        st.object_gate.set_fps(s.phone_fps if source == "phone" else s.object_fps)
        st.face_gate.set_fps(s.face_fps)
        want_objects = bool(info.extra_camera_objects if source == "phone" else info.ai_objects)
        want_people = want_objects or bool(info.people_phone if source == "phone" else info.people_camera)
        do_detect = want_people and st.object_gate.allow(now)
        do_face = bool(info.ai_identity) and source == "camera" and st.face_gate.allow(now)

        raised: list[str] = []

        if do_detect:
            found, raw_objects = await self._detect_objects(jpeg, info.prohibited_labels)
            if not want_objects:
                found = {}  # only counting people here
            if source == "phone":
                # the phone is placed to see the candidate AND the exam laptop: a screen there is expected, not prohibited
                found = {k: v for k, v in found.items() if k not in SCREEN_LABELS}
            change = st.presence.update(set(found), now) if want_objects else None
            if change:
                await self._lock(info, change != "unlock", sorted(st.presence.labels), source)
            for label in st.objects.update(set(found), now):
                matching_boxes = [o for o in raw_objects if o.get("label") == label]
                annotated = annotate_boxes(jpeg, matching_boxes)
                await self._raise(info, "PROHIBITED_DEVICE", "HIGH", annotated, evidence_key, now, {
                    "message": ("Camera phụ phát hiện vật cấm: " if source == "phone" else "Phát hiện vật cấm: ") + label,
                    "labels": [label],
                    "score": round(found.get(label, 0.0), 3),
                    "bboxes": [o.get("bbox") for o in matching_boxes if o.get("bbox")],
                    "source": "agent:objects:phone" if source == "phone" else "agent:objects",
                })
                raised.append("PROHIBITED_DEVICE")

            # people are counted on the whole body (YOLO "person"), so a covered or turned-away face still counts
            persons = [o for o in raw_objects if o.get("label") == "person"]
            if st.multi_person.update(len(persons), now):
                annotated = annotate_boxes(jpeg, persons)
                await self._raise(info, "MULTIPLE_PEOPLE", "HIGH", annotated, evidence_key, now, {
                    "message": f"{'Camera phụ phát hiện' if source == 'phone' else 'Phát hiện'} nhiều người trong khu vực thi ({len(persons)} người)",
                    "person_count": len(persons),
                    "bboxes": [o.get("bbox") for o in persons if o.get("bbox")],
                    "source": "agent:objects:phone" if source == "phone" else "agent:objects",
                })
                raised.append("MULTIPLE_PEOPLE")

            if source == "phone" and raw_objects:
                screens = [o for o in raw_objects if o.get("label") in SCREEN_LABELS]
                if st.phone_drift.update(len(persons) >= 1, len(screens) >= 1, now):
                    await self._raise(info, "PHONE_ORIENTATION_INVALID", "MEDIUM", jpeg, evidence_key, now, {
                        "message": "Camera phụ bị lệch góc (không thấy đồng thời thí sinh và màn hình laptop)",
                        "has_person": len(persons) >= 1,
                        "has_screen": len(screens) >= 1,
                        "source": "agent:objects:phone",
                    })
                    raised.append("PHONE_ORIENTATION_INVALID")

        if do_face:
            refs = await self._references(st, info)
            similarity: float | None = None
            if refs:
                count, emb = await self.ai.embedding(jpeg)
                if count == 1 and emb is not None:
                    similarity = best_similarity(refs, emb)
            if st.identity.update(similarity, now):
                await self._raise(info, "FACE_MISMATCH", "HIGH", jpeg, evidence_key, now, {
                    "message": "Khuôn mặt khác với khuôn mặt đã đăng ký của sinh viên",
                    "similarity": round(similarity if similarity is not None else 0.0, 4),
                    "threshold": st.identity.threshold,
                    "source": "agent:face",
                })
                raised.append("FACE_MISMATCH")
        return raised

    async def _lock(self, info: AttemptInfo, locked: bool, labels: list[str], source: str) -> None:
        """The paper lock is a convenience on top of the violation: a failed call must never stop the analysis."""
        if not info.object_lock:
            return
        try:
            ok = await self.core.object_lock(info, locked, labels, source)
            if locked and not ok:
                log.warning("attempt %s: the core refused the object lock (%s)", info.attempt_id, source)
            elif ok:
                log.info("attempt %s: paper %s (%s: %s)", info.attempt_id, "locked" if locked else "unlocked", source, ", ".join(labels) or "-")
        except Exception:  # noqa: BLE001
            log.warning("attempt %s: object lock call failed", info.attempt_id, exc_info=True)

    async def sweep(self) -> None:
        """Unlocks the papers whose camera stopped sending frames while an object was in view (left the room, track lost)."""
        now = self.clock()
        for st in list(self.states.values()):
            if st.info is not None and st.presence.stale(now):
                st.presence.reset()
                await self._lock(st.info, False, [], st.source)

    async def _raise(self, info: AttemptInfo, vtype: str, severity: str, jpeg: bytes, evidence_key: str, now: float, details: dict) -> None:
        evidence_id = await self.core.upload_evidence(info, jpeg)
        evidence_map: dict[str, str] = {}
        if evidence_id:
            evidence_map[evidence_key] = evidence_id

        # Bundle companion angles (e.g. screen + phone when camera triggers, or camera + screen when phone triggers)
        companions = self.latest_frames.get(info.attempt_id, {})
        for other_key, (other_jpeg, ts) in list(companions.items()):
            if other_key != evidence_key and (now - ts) <= FRAME_STALE_SEC:
                other_id = await self.core.upload_evidence(info, other_jpeg)
                if other_id:
                    evidence_map[other_key] = other_id

        if evidence_map:
            details = {**details, "evidence": evidence_map}
        await self.core.violation(info, vtype, severity, details, evidence_id, now)
