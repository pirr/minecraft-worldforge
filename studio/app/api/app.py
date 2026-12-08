"""api: thin HTTP layer. Parse the request → call a service → return JSON. No business rules here."""
from __future__ import annotations

import asyncio
import json
from typing import Optional

from fastapi import APIRouter, FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, StreamingResponse

from ..domain import (BuildRequest, DomainError, Invalid, JobKind, NewSheetRequest, NotFound, Refused, SheetSource,
                      to_dict)
from ..service import Services
from . import schemas

SSE_PERIOD = 2.0      # seconds between log checks of one stream


def create_api(svc: Services) -> APIRouter:
    r = APIRouter(prefix="/api")

    def j(x):
        return to_dict(x)

    # ── status / catalog ──
    @r.get("/status")
    def status(fresh: bool = False):
        return j(svc.status.get(fresh=fresh))

    @r.get("/mechanics")
    def mechanics():
        return j(svc.catalog.mechanics())

    @r.get("/tales")
    def tales():
        return j(svc.catalog.tales())

    # ── sheets ──
    @r.get("/sheets")
    def sheets():
        return j(svc.sheets.list())

    @r.get("/sheets/{name}")
    def sheet(name: str):
        return j(svc.sheets.get(name))

    @r.put("/sheets/{name}")
    def sheet_save(name: str, body: schemas.SheetSave):
        return j(svc.sheets.save(name, body.text))

    @r.post("/sheets")
    def sheet_create_manual(body: schemas.SheetCreateManual):
        """A sheet typed or pasted by the user (no model)."""
        return j(svc.sheets.save(body.name, body.text, create=True))

    @r.delete("/sheets/{name}")
    def sheet_delete(name: str):
        svc.sheets.delete(name)
        return {"ok": True}

    @r.post("/sheets/generate", status_code=202)
    def sheet_generate(body: schemas.SheetNew):
        req = NewSheetRequest(body.name, SheetSource(body.source), body.tale_index, body.text, body.episode,
                              body.mechanics, body.force)
        return j(svc.sheets.create(req))

    # ── builds ──
    @r.get("/builds/suggest")
    def build_suggest(sheet: str):
        return j(svc.builds.suggest(sheet))

    @r.post("/builds/validate")
    def build_validate(body: schemas.BuildStart):
        return {"errors": svc.builds.validate(BuildRequest(**body.model_dump()))}

    @r.post("/builds", status_code=202)
    def build_start(body: schemas.BuildStart):
        return j(svc.builds.start(BuildRequest(**body.model_dump())))

    @r.get("/builds/{job_id}/progress")
    def build_progress(job_id: str):
        return j(svc.builds.progress(job_id))

    # ── the experiment queue (./wf queue): its builds and the experiments waiting after it ──
    @r.get("/experiment")
    def experiment():
        e = svc.experiments.current()
        return j(e) if e else None

    # ── jobs ──
    @r.get("/jobs")
    def jobs(kind: Optional[str] = None, limit: int = 50):
        svc.status.get()          # refreshes job states (cached)
        return j(svc.jobs.list(JobKind(kind) if kind else None, limit))

    @r.get("/jobs/{job_id}")
    def job(job_id: str):
        svc.status.get()
        return j(svc.jobs.get(job_id))

    @r.post("/jobs/{job_id}/stop")
    def job_stop(job_id: str):
        return j(svc.stop_job(job_id))

    @r.get("/jobs/{job_id}/log")
    def job_log(job_id: str, offset: Optional[int] = None):
        text, nxt = svc.jobs.read_log(job_id, offset)
        return {"text": text, "next": nxt}

    @r.get("/jobs/{job_id}/events")
    async def job_events(job_id: str, request: Request, offset: Optional[int] = None):
        """SSE: `log` {text,next}, `job` (the job), `progress` (builds), `end` when the job is over."""
        await run_in_threadpool(svc.jobs.get, job_id)      # 404 before the stream starts

        async def gen():
            pos = offset
            while True:
                await run_in_threadpool(svc.status.get)
                text, pos2 = await run_in_threadpool(svc.jobs.read_log, job_id, pos)
                if text or pos is None:
                    yield _sse("log", {"text": text, "next": pos2})
                pos = pos2
                jb = await run_in_threadpool(svc.jobs.get, job_id)
                if jb.kind == JobKind.BUILD:
                    yield _sse("progress", to_dict(await run_in_threadpool(svc.builds.progress, job_id)))
                yield _sse("job", to_dict(jb))
                if not jb.active:
                    text, pos = await run_in_threadpool(svc.jobs.read_log, job_id, pos)
                    if text:
                        yield _sse("log", {"text": text, "next": pos})
                    yield _sse("end", {"state": jb.state.value})
                    return
                for _ in range(int(SSE_PERIOD * 10)):
                    if await request.is_disconnected():
                        return
                    await asyncio.sleep(0.1)

        return StreamingResponse(gen(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    # ── worlds ──
    @r.get("/worlds")
    def worlds(studio: bool = False):
        return j(svc.worlds.list(studio_only=studio))

    @r.get("/worlds/{run}")
    def world(run: str):
        return j(svc.worlds.get(run))

    # ── play server ──
    @r.get("/play")
    def play_status():
        return j(svc.play.server())

    @r.get("/play/online")
    def play_online():
        return j(svc.play.online())

    @r.post("/play", status_code=202)
    def play_start(body: schemas.PlayStart):
        return j(svc.play.play(body.run, body.confirm, body.force))

    @r.post("/play/stop")
    def play_stop(body: schemas.PlayStop):
        return {"message": svc.play.stop(body.confirm)}

    return r


def _sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def create_app(svc: Services) -> FastAPI:
    app = FastAPI(title="Мастерская миров", version="1.0")

    @app.exception_handler(DomainError)
    async def domain_error(_req, e: DomainError):
        code = 404 if isinstance(e, NotFound) else 400 if isinstance(e, Invalid) else 409 if isinstance(e, Refused) else 500
        return JSONResponse({"error": e.code, "message": e.message, "details": e.details}, status_code=code)

    @app.exception_handler(RuntimeError)
    async def infra_error(_req, e: RuntimeError):
        return JSONResponse({"error": "host", "message": f"Ошибка на хосте: {e}", "details": {}}, status_code=502)

    app.include_router(create_api(svc))
    return app
