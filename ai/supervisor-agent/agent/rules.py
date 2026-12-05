from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field


@dataclass
class Window:
    """The last `size` observations of one condition; fires when `need` of them are positive, then stays quiet for `cooldown` s."""

    size: int
    need: int
    cooldown: float
    seen: deque = field(default_factory=deque)
    last_fire: float = float("-inf")

    def push(self, positive: bool, now: float) -> bool:
        self.seen.append(positive)
        while len(self.seen) > self.size:
            self.seen.popleft()
        if sum(self.seen) >= self.need and now - self.last_fire >= self.cooldown:
            self.last_fire = now
            self.seen.clear()
            return True
        return False


class ObjectRule:
    """A prohibited object must show up in `need` of the last `size` analysed frames (default 2 of 3: a single glitchy frame is not evidence)."""

    def __init__(self, cooldown: float = 60.0, size: int = 3, need: int = 2):
        self.cooldown, self.size, self.need = cooldown, size, need
        self.windows: dict[str, Window] = {}

    def update(self, labels: set[str], now: float) -> list[str]:
        fired: list[str] = []
        for label in labels | set(self.windows):
            w = self.windows.setdefault(label, Window(size=self.size, need=self.need, cooldown=self.cooldown))
            if w.push(label in labels, now):
                fired.append(label)
        return sorted(fired)


class IdentityRule:
    """A different face must be seen in `need` of the last `size` frames that contain exactly one face (default 3 of 5)."""

    def __init__(self, threshold: float = 0.35, cooldown: float = 120.0, size: int = 5, need: int = 3):
        self.threshold = threshold
        self.window = Window(size=size, need=need, cooldown=cooldown)

    def update(self, similarity: float | None, now: float) -> bool:
        if similarity is None:  # no face / several faces: the on-device checks report those, nothing to judge here
            return False
        return self.window.push(similarity < self.threshold, now)


class MultiPersonRule:
    """Fires when >1 person is detected in `need` of the last `size` frames (default 2 of 3)."""

    def __init__(self, cooldown: float = 60.0, size: int = 3, need: int = 2):
        self.window = Window(size=size, need=need, cooldown=cooldown)

    def update(self, person_count: int, now: float) -> bool:
        return self.window.push(person_count > 1, now)


class PhoneDriftRule:
    """Fires when the secondary mobile camera stops seeing a person or laptop in 4 of the last 5 frames."""

    def __init__(self, cooldown: float = 120.0):
        self.window = Window(size=5, need=4, cooldown=cooldown)

    def update(self, has_person: bool, has_screen: bool, now: float) -> bool:
        return self.window.push(not (has_person and has_screen), now)


@dataclass
class Presence:
    """Whether a prohibited object is in view right now: drives the paper lock, independent of the violation cooldown.

    Enters "present" when `need` of the last `size` frames show one (same evidence as ObjectRule), leaves on a frame
    without any once there were `clear_frames` such frames in a row or the last sighting is `clear_seconds` old.
    While present it asks for a refresh every `refresh` s so a client that reconnected gets the lock again; when no
    frame comes at all for `silence` s (track stopped, candidate left) `stale` says the lock should be dropped.
    """

    size: int = 3
    need: int = 2
    clear_frames: int = 3
    clear_seconds: float = 5.0
    refresh: float = 15.0
    silence: float = 10.0
    present: bool = False
    labels: set = field(default_factory=set)
    seen: deque = field(default_factory=deque)
    misses: int = 0
    last_frame: float = float("-inf")
    last_positive: float = float("-inf")
    last_sent: float = float("-inf")

    def update(self, labels: set[str], now: float) -> str | None:
        """Returns "lock" (entered, or new labels), "refresh", "unlock" or None."""
        self.last_frame = now
        self.seen.append(set(labels))
        while len(self.seen) > self.size:
            self.seen.popleft()
        if labels:
            self.misses = 0
            self.last_positive = now
        else:
            self.misses += 1

        if not self.present:
            if sum(1 for s in self.seen if s) >= self.need:
                self.present = True
                self.labels = set().union(*self.seen)
                self.last_sent = now
                return "lock"
            return None
        if not labels and (self.misses >= self.clear_frames or now - self.last_positive >= self.clear_seconds):
            self.reset()
            return "unlock"
        if labels - self.labels:
            self.labels |= labels
            self.last_sent = now
            return "lock"
        if now - self.last_sent >= self.refresh:
            self.last_sent = now
            return "refresh"
        return None

    def stale(self, now: float) -> bool:
        """Present, but no frame arrived for `silence` s (the track stopped or the candidate left)."""
        return self.present and now - self.last_frame >= self.silence

    def reset(self) -> None:
        self.present = False
        self.labels = set()
        self.seen.clear()
        self.misses = 0
        self.last_sent = float("-inf")
