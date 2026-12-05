from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import datetime, timezone

import httpx
import numpy as np

from .config import Config
from .settings import AgentSettings
from .signing import sign

log = logging.getLogger("agent")


@dataclass
class AttemptInfo:
    attempt_id: int
    exam_id: int
    user_id: int
    org_id: int
    running: bool
    ai_objects: bool
    ai_identity: bool
    extra_camera_objects: bool
    has_reference: bool
    # classes this exam treats as prohibited; empty = whatever the object service flags by default
    prohibited_labels: tuple[str, ...] = ()
    # lock the paper while a prohibited object is in view (cores without the option: on)
    object_lock: bool = True
    # count people (YOLO "person") on that camera even when no prohibited object is watched there
    people_camera: bool = False
    people_phone: bool = False

    @staticmethod
    def parse(d: dict) -> "AttemptInfo":
        c = d.get("config", {})
        return AttemptInfo(
            attempt_id=int(d["attempt_id"]), exam_id=int(d["exam_id"]), user_id=int(d["user_id"]), org_id=int(d.get("org_id", 0)),
            running=bool(d.get("running")), ai_objects=bool(c.get("ai_objects")), ai_identity=bool(c.get("ai_identity")),
            extra_camera_objects=bool(c.get("extra_camera_objects")), has_reference=bool(d.get("has_reference")),
            prohibited_labels=tuple(str(x) for x in (c.get("prohibited_labels") or ())),
            object_lock=bool(c.get("ai_object_lock", True)),
            people_camera=bool(c.get("people_camera")), people_phone=bool(c.get("people_phone")),
        )


class Core:
    """Signed calls into the Laravel core and the record service."""

    def __init__(self, cfg: Config, http: httpx.AsyncClient | None = None):
        self.cfg = cfg
        self.http = http or httpx.AsyncClient(timeout=8.0)

    def _signed(self, body: bytes = b"") -> dict[str, str]:
        return sign(self.cfg.internal_secret, body)

    async def agent_config(self) -> dict | None:
        """The analysis settings tuned by the root admin; None when the core answers something else than 200."""
        r = await self.http.get(f"{self.cfg.core_url}/api/internal/v1/agent/config", headers=self._signed())
        return r.json() if r.status_code == 200 else None

    async def attempt(self, attempt_id: int) -> AttemptInfo | None:
        r = await self.http.get(f"{self.cfg.core_url}/api/internal/v1/agent/attempts/{attempt_id}", headers=self._signed())
        return AttemptInfo.parse(r.json()) if r.status_code == 200 else None

    async def lookup(self, user_id: int, exam_id: int) -> AttemptInfo | None:
        r = await self.http.get(f"{self.cfg.core_url}/api/internal/v1/agent/attempts/lookup", params={"user": user_id, "exam": exam_id}, headers=self._signed())
        return AttemptInfo.parse(r.json()) if r.status_code == 200 else None

    async def face_reference(self, attempt_id: int) -> bytes | None:
        r = await self.http.get(f"{self.cfg.core_url}/api/internal/v1/agent/attempts/{attempt_id}/face-reference", headers=self._signed())
        return r.content if r.status_code == 200 else None

    async def face_embeddings(self, attempt_id: int) -> list[np.ndarray]:
        """Embeddings of every angle of a phone enrolment; empty when the core only has the single photo (or is older)."""
        r = await self.http.get(f"{self.cfg.core_url}/api/internal/v1/agent/attempts/{attempt_id}/face-embeddings", headers=self._signed())
        if r.status_code != 200:
            return []
        return [np.asarray(e, dtype=np.float32) for e in r.json().get("embeddings", []) if e]

    async def upload_evidence(self, info: AttemptInfo, jpeg: bytes) -> str | None:
        r = await self.http.post(
            f"{self.cfg.record_url}/internal/v1/evidence",
            params={"exam_id": info.exam_id, "attempt_id": info.attempt_id, "org_id": info.org_id},
            content=jpeg,
            headers={**self._signed(jpeg), "Content-Type": "image/jpeg"},
        )
        return r.json().get("evidence_id") if r.status_code == 200 else None

    async def object_lock(self, info: AttemptInfo, locked: bool, labels: list[str], source: str) -> bool:
        """Tells the core a prohibited object is in view (or gone) so it locks (or unlocks) the candidate's paper."""
        body = json.dumps({"locked": locked, "labels": labels, "source": source}).encode()
        r = await self.http.post(
            f"{self.cfg.core_url}/api/internal/v1/agent/attempts/{info.attempt_id}/object-lock",
            content=body, headers={**self._signed(body), "Content-Type": "application/json", "Accept": "application/json"},
        )
        return r.status_code == 200

    async def violation(self, info: AttemptInfo, vtype: str, severity: str, details: dict, evidence_id: str | None, now: float) -> bool:
        occurred = datetime.fromtimestamp(now, tz=timezone.utc).isoformat()
        item = {
            "client_event_id": f"agent:{info.attempt_id}:{vtype}:{int(now * 1000)}",
            "attempt_id": info.attempt_id,
            "violation_type": vtype,
            "severity": severity,
            "details": details,
            "occurred_at": occurred,
        }
        if evidence_id:
            item["evidence_id"] = evidence_id
        body = json.dumps({"batch_id": item["client_event_id"], "violations": [item]}).encode()
        r = await self.http.post(f"{self.cfg.core_url}/api/internal/v1/events/bulk", content=body, headers={**self._signed(body), "Content-Type": "application/json"})
        return r.status_code == 200


class AI:
    """The face and object services."""

    def __init__(self, cfg: Config, http: httpx.AsyncClient | None = None, settings=AgentSettings):
        self.cfg = cfg
        self.http = http or httpx.AsyncClient(timeout=6.0)
        self.headers = {"X-AI-Token": cfg.ai_token} if cfg.ai_token else {}
        self.settings = settings
        self.refused_model: str | None = None

    async def detect(self, jpeg: bytes, labels: tuple[str, ...] = ()) -> tuple[dict[str, float], list[dict]]:
        """Prohibited labels with their best score, plus the raw list of all detected objects with bounding boxes."""
        s = self.settings()
        params: dict = {"min_score": s.object_min_score}
        if s.object_model and s.object_model != self.refused_model:
            params["model"] = s.object_model
        url = f"{self.cfg.object_url}/v1/detect"
        r = await self.http.post(url, params=params, files={"frame": ("f.jpg", jpeg, "image/jpeg")}, headers=self.headers)
        if r.status_code == 422 and "model" in params:
            # the service does not have that model (an image built without YOLO, an older service): use its default
            self.refused_model = params.pop("model")
            log.warning("object service refused model %s (%s), using its default model", self.refused_model, r.text[:200])
            r = await self.http.post(url, params=params, files={"frame": ("f.jpg", jpeg, "image/jpeg")}, headers=self.headers)
        if r.status_code != 200:
            return {}, []
        out = r.json()
        objects = list(out.get("objects", []))
        flagged = set(labels) if labels else set(out.get("prohibited", []))
        best: dict[str, float] = {}
        for o in objects:
            if o["label"] in flagged:
                best[o["label"]] = max(best.get(o["label"], 0.0), float(o["score"]))
        return best, objects

    async def prohibited(self, jpeg: bytes, labels: tuple[str, ...] = ()) -> dict[str, float]:
        """Prohibited labels in the picture with their best score. `labels` is the exam's own list (default: the service's)."""
        best, _ = await self.detect(jpeg, labels)
        return best

    async def embedding(self, jpeg: bytes) -> tuple[int, np.ndarray | None]:
        r = await self.http.post(f"{self.cfg.face_url}/v1/embed", files={"frame": ("f.jpg", jpeg, "image/jpeg")}, headers=self.headers)
        if r.status_code != 200:
            return 0, None
        d = r.json()
        return int(d["count"]), (np.asarray(d["embedding"], dtype=np.float32) if d.get("embedding") else None)


def cosine(a: np.ndarray, b: np.ndarray) -> float:
    na, nb = float(np.linalg.norm(a)), float(np.linalg.norm(b))
    return 0.0 if na == 0 or nb == 0 else float(np.dot(a, b) / (na * nb))


def best_similarity(refs: list[np.ndarray], emb: np.ndarray) -> float | None:
    """The live face against every enrolled angle: the closest one counts. References of another size (another face model) are skipped."""
    scores = [cosine(r, emb) for r in refs if r.shape == emb.shape]
    return max(scores) if scores else None
