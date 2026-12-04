from __future__ import annotations

import logging
import os
import time
from dataclasses import dataclass, fields, replace
from typing import Awaitable, Callable

log = logging.getLogger("agent")

# field -> (min, max); the core validates the same bounds, these only protect the agent from a bad payload
BOUNDS: dict[str, tuple[float, float]] = {
    "face_fps": (0.2, 5), "object_fps": (0.2, 5), "phone_fps": (0.2, 5), "screen_fps": (0.05, 2),
    "object_min_score": (0.2, 0.95), "face_match_threshold": (0.1, 0.9),
    "device_window": (1, 20), "device_need": (1, 20), "device_cooldown": (10, 3600),
    "face_window": (1, 20), "face_need": (1, 20), "face_cooldown": (10, 3600),
    "people_window": (1, 20), "people_need": (1, 20), "people_cooldown": (10, 3600),
}


@dataclass(frozen=True)
class AgentSettings:
    """What the root admin tunes at /admin/platform/ai-tuning (served by GET /api/internal/v1/agent/config)."""

    face_fps: float = 0.5
    object_fps: float = 1.0
    phone_fps: float = 1.0
    screen_fps: float = 0.2
    object_min_score: float = 0.5
    face_match_threshold: float = 0.35
    object_model: str = ""  # empty: whatever the object service uses by default
    device_window: int = 3
    device_need: int = 2
    device_cooldown: float = 60.0
    face_window: int = 5
    face_need: int = 3
    face_cooldown: float = 120.0
    people_window: int = 3
    people_need: int = 2
    people_cooldown: float = 60.0

    @property
    def camera_fps(self) -> float:
        """The candidate camera is sampled at the faster of its two checks; each check then takes its own share."""
        return max(self.face_fps, self.object_fps)

    def merged(self, data: dict) -> "AgentSettings":
        """These settings overridden by the known, valid fields of `data` (unknown keys and bad values are ignored)."""
        out: dict = {}
        for f in fields(self):
            if f.name not in data or data[f.name] is None:
                continue
            v = data[f.name]
            try:
                if f.name == "object_model":
                    out[f.name] = str(v).strip()[:64]
                    continue
                num = float(v)
                lo, hi = BOUNDS[f.name]
                num = min(hi, max(lo, num))
                out[f.name] = int(round(num)) if f.type in (int, "int") else num
            except (TypeError, ValueError):
                continue
        s = replace(self, **out)
        return replace(
            s,
            device_need=min(s.device_need, s.device_window),
            face_need=min(s.face_need, s.face_window),
            people_need=min(s.people_need, s.people_window),
        )

    @staticmethod
    def from_env() -> "AgentSettings":
        """Used until the core answers (and whenever it never does)."""
        env = {
            "object_fps": os.getenv("AGENT_FPS"),
            "face_fps": os.getenv("AGENT_FACE_FPS"),
            "phone_fps": os.getenv("AGENT_PHONE_FPS"),
            "screen_fps": os.getenv("AGENT_SCREEN_FPS"),
            "object_min_score": os.getenv("OBJECT_MIN_SCORE"),
            "face_match_threshold": os.getenv("FACE_MATCH_THRESHOLD"),
            "object_model": os.getenv("OBJECT_MODEL"),
        }
        return AgentSettings().merged({k: v.strip() for k, v in env.items() if v and v.strip()})


class SettingsStore:
    """The current settings. `refresh()` asks the core at most every `ttl` s; if it cannot, the last good answer stays
    (the env defaults until the core has answered once)."""

    def __init__(
        self,
        base: AgentSettings,
        fetch: Callable[[], Awaitable[dict | None]] | None = None,
        ttl: float = 60.0,
        clock: Callable[[], float] = time.monotonic,
    ):
        self.base, self.fetch, self.ttl, self.clock = base, fetch, ttl, clock
        self.current = base
        self.source = "env"
        self.fetched_at = float("-inf")

    def __call__(self) -> AgentSettings:
        return self.current

    async def refresh(self, force: bool = False) -> AgentSettings:
        now = self.clock()
        if self.fetch is None or (not force and now - self.fetched_at < self.ttl):
            return self.current
        self.fetched_at = now
        try:
            data = await self.fetch()
        except Exception as e:  # noqa: BLE001 - the core may be down or restarting
            data = None
            log.warning("agent config: the core is unreachable (%s), keeping the %s settings", e.__class__.__name__, self.source)
        if data:
            new = self.base.merged(data)
            if new != self.current:
                log.info("agent config from the core: %s", new)
            self.current, self.source = new, "core"
        return self.current
