from __future__ import annotations

import asyncio
import logging
import re
import time

import numpy as np
from livekit import api, rtc

from .clients import Core
from .config import Config
from .frames import Throttle, to_jpeg
from .pipeline import Pipeline

log = logging.getLogger("agent")

EXAM_ROOM = re.compile(r"^exam-(\d+)$")
PHONE_ROOM = re.compile(r"^cam2-(\d+)-(\d+)$")
FRAME_SILENCE = 15.0  # seconds without a frame from a watched track before the session is rejoined
CANDIDATE = re.compile(r"^attempt-(\d+)$")


def classify(room: str, identity: str):
    """(key, source, resolver args) for a participant worth watching, else None.

    exam-<E> / attempt-<A>      the candidate's own camera
    cam2-<U>-<E> / phone        the phone camera of student U in exam E
    """
    if EXAM_ROOM.match(room) and (m := CANDIDATE.match(identity)):
        return f"a{m.group(1)}", "camera", ("attempt", int(m.group(1)))
    if (m := PHONE_ROOM.match(room)) and identity == "phone":
        return f"p{m.group(1)}-{m.group(2)}", "phone", ("phone", int(m.group(1)), int(m.group(2)))
    return None


def watched_room(name: str) -> bool:
    return bool(EXAM_ROOM.match(name) or PHONE_ROOM.match(name))


class RoomSession:
    """The agent inside one room: hidden, subscribed only to camera video, one sampling worker per watched track."""

    def __init__(self, sup: "Supervisor", name: str):
        self.sup, self.name = sup, name
        self.room = rtc.Room()
        self.workers: dict[str, asyncio.Task] = {}
        self.gone = asyncio.Event()
        # identity -> monotonic time of the newest frame (or of the subscription while none came yet)
        self.last_frame: dict[str, float] = {}
        self.watchdog: asyncio.Task | None = None

    def _token(self) -> str:
        c = self.sup.cfg
        grants = api.VideoGrants(room_join=True, room=self.name, can_subscribe=True, can_publish=False, can_publish_data=False, hidden=True)
        return api.AccessToken(c.api_key, c.api_secret).with_identity(f"agent-{int(time.time())}").with_name("Supervisor agent").with_grants(grants).to_jwt()

    async def join(self) -> None:
        r = self.room
        r.on("track_published", self._published)
        r.on("track_subscribed", self._subscribed)
        r.on("track_unsubscribed", self._unsubscribed)
        r.on("participant_disconnected", lambda p: self._stop(p.identity))
        r.on("disconnected", lambda *_: self._mark_gone("disconnected"))
        r.on("connection_state_changed", lambda state: log.info("%s: connection %s", self.name, state))
        await r.connect(self.sup.cfg.livekit_url, self._token(), rtc.RoomOptions(auto_subscribe=False))
        for p in r.remote_participants.values():
            for pub in p.track_publications.values():
                self._published(pub, p)
        self.watchdog = asyncio.create_task(self._watch_frames())

    def _mark_gone(self, why: str) -> None:
        if not self.gone.is_set():
            log.warning("%s: session lost (%s), it will be joined again", self.name, why)
            self.gone.set()

    async def _watch_frames(self) -> None:
        """A session can survive a LiveKit restart in name only: subscribed, but no video arrives. Rejoin then."""
        while not self.gone.is_set():
            await asyncio.sleep(5)
            now = time.monotonic()
            for identity, at in list(self.last_frame.items()):
                if now - at > FRAME_SILENCE:
                    self._mark_gone(f"no video from {identity} for {int(now - at)} s")
                    return

    def _published(self, pub: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant) -> None:
        if pub.kind == rtc.TrackKind.KIND_VIDEO and classify(self.name, participant.identity):
            if pub.source in (rtc.TrackSource.SOURCE_CAMERA, rtc.TrackSource.SOURCE_SCREENSHARE):
                pub.set_subscribed(True)

    def _subscribed(self, track: rtc.Track, pub: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant) -> None:
        target = classify(self.name, participant.identity)
        if not target or track.kind != rtc.TrackKind.KIND_VIDEO:
            return
        if pub.source == rtc.TrackSource.SOURCE_SCREENSHARE and target[2][0] == "attempt":
            wkey = f"{participant.identity}:screen"
            self._stop(wkey)
            self.workers[wkey] = asyncio.create_task(self._watch_screen(track, target[2][1]))
            return
        self._stop(participant.identity)
        self.last_frame[participant.identity] = time.monotonic()
        self.workers[participant.identity] = asyncio.create_task(self._watch(track, target, participant.identity))
        log.info("watching %s in %s", participant.identity, self.name)

    def _unsubscribed(self, track, pub, participant) -> None:
        if getattr(pub, "source", None) == rtc.TrackSource.SOURCE_SCREENSHARE:
            self._stop(f"{participant.identity}:screen")
        else:
            self._stop(participant.identity)

    def _stop(self, identity: str) -> None:
        self.last_frame.pop(identity, None)
        t = self.workers.pop(identity, None)
        if t:
            t.cancel()
        ts = self.workers.pop(f"{identity}:screen", None)
        if ts:
            ts.cancel()

    async def _watch_screen(self, track: rtc.Track, attempt_id: int) -> None:
        """Samples the candidate's screen share (`screen_fps`, default 0.2) so violations can bundle a screen snapshot."""
        settings = self.sup.pipeline.settings
        throttle = Throttle(settings().screen_fps)
        stream = rtc.VideoStream(track, capacity=1, format=rtc.VideoBufferType.RGB24)
        try:
            async for ev in stream:
                throttle.set_fps(settings().screen_fps)
                if not throttle.allow(time.monotonic()):
                    continue
                f = ev.frame
                rgb = np.frombuffer(f.data, dtype=np.uint8).reshape(f.height, f.width, 3)
                self.sup.pipeline.record_frame(attempt_id, "screen", to_jpeg(rgb, max_width=960, quality=68))
        finally:
            await stream.aclose()

    async def _watch(self, track: rtc.Track, target, identity: str = "") -> None:
        key, source, args = target
        core: Core = self.sup.core
        resolve = (lambda: core.attempt(args[1])) if args[0] == "attempt" else (lambda: core.lookup(args[1], args[2]))
        settings = self.sup.pipeline.settings
        rate = (lambda: settings().phone_fps) if source == "phone" else (lambda: settings().camera_fps)
        throttle = Throttle(rate())
        stream = rtc.VideoStream(track, capacity=1, format=rtc.VideoBufferType.RGB24)
        try:
            first = True
            async for ev in stream:
                throttle.set_fps(rate())
                self.last_frame[identity] = time.monotonic()
                if first:
                    first = False
                    log.info("%s: first frame from %s (%sx%s)", self.name, identity, ev.frame.width, ev.frame.height)
                if not throttle.allow(time.monotonic()):
                    continue
                f = ev.frame
                rgb = np.frombuffer(f.data, dtype=np.uint8).reshape(f.height, f.width, 3)
                try:
                    await self.sup.pipeline.process(key, source, to_jpeg(rgb), resolve)
                except Exception:  # noqa: BLE001 - one bad frame or a flaky service must not end the watch
                    log.exception("frame analysis failed for %s", key)
        finally:
            await stream.aclose()

    async def leave(self) -> None:
        if self.watchdog:
            self.watchdog.cancel()
        for t in list(self.workers.values()):
            t.cancel()
        self.workers.clear()
        self.last_frame.clear()
        try:
            await self.room.disconnect()
        except Exception:  # noqa: BLE001 - a dead connection may fail to close politely
            log.debug("disconnect of %s failed", self.name)


class Supervisor:
    """Joins the rooms worth watching. Webhooks tell it about new ones; a slow reconcile against the LiveKit API is the net."""

    def __init__(self, cfg: Config, core: Core, pipeline: Pipeline):
        self.cfg, self.core, self.pipeline = cfg, core, pipeline
        self.rooms: dict[str, RoomSession] = {}
        self._lock = asyncio.Lock()

    async def ensure(self, name: str) -> None:
        if not watched_room(name):
            return
        async with self._lock:
            cur = self.rooms.get(name)
            if cur and not cur.gone.is_set():
                return
            if cur:
                self.rooms.pop(name, None)
                await cur.leave()
            session = RoomSession(self, name)
            try:
                await session.join()
            except Exception:  # noqa: BLE001
                log.exception("could not join %s", name)
                return
            self.rooms[name] = session

    async def drop(self, name: str) -> None:
        async with self._lock:
            s = self.rooms.pop(name, None)
        if s:
            await s.leave()

    async def reconcile(self) -> None:
        """Join every watched room that exists, leave the ones that no longer do."""
        lk = api.LiveKitAPI(self.cfg.livekit_http, self.cfg.api_key, self.cfg.api_secret)
        try:
            live = {r.name for r in (await lk.room.list_rooms(api.ListRoomsRequest())).rooms if watched_room(r.name)}
        finally:
            await lk.aclose()
        for name in live:
            await self.ensure(name)
        for name in list(self.rooms):
            if name not in live or self.rooms[name].gone.is_set():
                await self.drop(name)

    async def on_event(self, event: str, room: str) -> None:
        if event in ("room_started", "participant_joined", "track_published"):
            await self.ensure(room)
        elif event == "room_finished":
            await self.drop(room)
