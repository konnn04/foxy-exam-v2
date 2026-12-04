from __future__ import annotations

import os
import secrets

from fastapi import Body, Depends, FastAPI, File, Header, HTTPException, Query, UploadFile

from .engine import DEFAULT_PROHIBITED, ModelError, ObjectEngine

MAX_BYTES = 6 * 1024 * 1024
TOKEN = os.getenv("AI_TOKEN", "")
PROHIBITED = tuple(s.strip() for s in os.getenv("PROHIBITED_LABELS", ",".join(DEFAULT_PROHIBITED)).split(",") if s.strip())


def create_app(engine: ObjectEngine | None = None, prohibited: tuple[str, ...] = PROHIBITED) -> FastAPI:
    engine = engine or ObjectEngine()
    app = FastAPI(title="FoxyExam prohibited-object service", version="1.1.0")

    def guard(x_ai_token: str = Header(default="")):
        if TOKEN and not secrets.compare_digest(x_ai_token, TOKEN):
            raise HTTPException(401, "invalid token")

    @app.get("/health")
    def health():
        out = {"ok": True, "service": "objects", "ready": engine.ready, "device": getattr(engine, "device", "cpu"), "prohibited": list(prohibited)}
        if hasattr(engine, "status"):
            out["models"] = engine.status()
        return out

    @app.post("/v1/detect", dependencies=[Depends(guard)])
    async def detect(
        frame: UploadFile = File(...),
        min_score: float = Query(0.5, ge=0.1, le=0.99),
        model: str | None = Query(None, max_length=64),
    ):
        data = await frame.read(MAX_BYTES + 1)
        if not data or len(data) > MAX_BYTES:
            raise HTTPException(413 if data else 400, "image missing or too large")
        try:
            found = engine.detect(data, min_score, model=model) if model else engine.detect(data, min_score)
        except ModelError as e:
            raise HTTPException(422, str(e)) from e
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, f"cannot analyse image: {e}") from e
        objects = [{"label": d.label, "score": round(d.score, 3), "bbox": [round(v, 1) for v in d.bbox]} for d in found]
        flagged = sorted({d.label for d in found if d.label in prohibited})
        return {"objects": objects, "prohibited": flagged, **({"model": model} if model else {})}

    @app.post("/v1/model", dependencies=[Depends(guard)])
    def switch_model(model: str = Body(..., embed=True, max_length=64), preload: bool = Body(True, embed=True)):
        """Makes `model` the default for requests without a `model` parameter (and loads it now unless preload=false)."""
        if not hasattr(engine, "set_default"):
            raise HTTPException(501, "this engine has a single model")
        try:
            engine.set_default(model, preload=preload)
        except ModelError as e:
            raise HTTPException(422, str(e)) from e
        return {"ok": True, "models": engine.status()}

    return app


app = create_app()
