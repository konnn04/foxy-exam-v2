from __future__ import annotations

import asyncio
import contextlib
import hmac
import logging
import os
from dataclasses import asdict

from fastapi import FastAPI, Header, HTTPException, Request
from livekit import api

from .clients import AI, Core
from .config import Config
from .pipeline import Pipeline
from .settings import AgentSettings, SettingsStore
from .supervisor import Supervisor

log = logging.getLogger("agent")
RECONCILE_EVERY = float(os.getenv("AGENT_RECONCILE_SECONDS", "10"))
SWEEP_EVERY = 2.0  # how often papers locked by a camera that went silent are checked
CONFIG_EVERY = float(os.getenv("AGENT_CONFIG_SECONDS", "60"))


def create_app(cfg: Config | None = None) -> FastAPI:
    if not logging.getLogger().handlers:
        logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO").upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
        logging.getLogger("httpx").setLevel(logging.WARNING)
    cfg = cfg or Config.from_env()
    core = Core(cfg)
    settings = SettingsStore(AgentSettings.from_env(), core.agent_config, ttl=CONFIG_EVERY)
    ai = AI(cfg, settings=settings)
    pipeline = Pipeline(core, ai, settings=settings)
    sup = Supervisor(cfg, core, pipeline)
    receiver = api.WebhookReceiver(api.TokenVerifier(cfg.api_key, cfg.api_secret))

    async def reconcile_loop():
        while True:
            try:
                await sup.reconcile()
            except Exception:  # noqa: BLE001
                log.exception("reconcile failed")
            await asyncio.sleep(RECONCILE_EVERY)

    async def sweep_loop():
        while True:
            await asyncio.sleep(SWEEP_EVERY)
            try:
                await pipeline.sweep()
            except Exception:  # noqa: BLE001
                log.exception("lock sweep failed")

    async def config_loop():
        while True:
            await settings.refresh(force=True)
            await asyncio.sleep(CONFIG_EVERY)

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI):
        tasks = [asyncio.create_task(config_loop()), asyncio.create_task(reconcile_loop()), asyncio.create_task(sweep_loop())]
        yield
        for task in tasks:
            task.cancel()
        for name in list(sup.rooms):
            await sup.drop(name)

    app = FastAPI(title="FoxyExam supervisor agent", version="1.0.0", lifespan=lifespan)

    @app.get("/health")
    def health():
        s = settings()
        return {"ok": True, "service": "agent", "rooms": sorted(sup.rooms), "fps": s.camera_fps, "settings_source": settings.source, "settings": asdict(s)}

    @app.post("/webhook")
    async def webhook(request: Request, authorization: str = Header(default="")):
        body = (await request.body()).decode()
        try:
            event = receiver.receive(body, authorization)
        except Exception as e:  # noqa: BLE001 - bad signature or body
            raise HTTPException(401, "bad webhook") from e
        asyncio.create_task(sup.on_event(event.event, event.room.name))
        return {"ok": True}

    @app.post("/v1/watch")
    async def watch(request: Request, x_ai_token: str = Header(default="")):
        """The core calls this when a candidate starts or resumes an exam that uses AI: join that room now."""
        if not cfg.ai_token or not hmac.compare_digest(x_ai_token, cfg.ai_token):
            raise HTTPException(401, "bad token")
        try:
            body = await request.json()
            exam_id, user_id = int(body["exam_id"]), int(body.get("user_id") or 0)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(422, "exam_id and user_id are required") from e
        rooms = [f"exam-{exam_id}"] + ([f"cam2-{user_id}-{exam_id}"] if body.get("phone") and user_id else [])
        for name in rooms:
            asyncio.create_task(sup.ensure(name))
        log.info("woken for %s (attempt %s)", ", ".join(rooms), body.get("attempt_id"))
        return {"ok": True, "rooms": rooms}

    return app

