"""Builds: a world from a sheet with pipeline/build-world.sh (background job "build"), its progress, and stopping it."""
from __future__ import annotations

import json
import os
import re

from ..domain import (BuildProgress, BuildRequest, BuildSuggestion, Invalid, Job, JobKind, JobState, NotFound,
                      Refused)
from .context import Ctx
from .jobs import JobsService
from .sheets import NAME_RX, SheetsService, stop_model_if_idle
from .status import BUILD_UNIT, StatusService

ID_RX = re.compile(r"^[a-z][a-z0-9]{2,15}$")
WORLD_NAME_RX = re.compile(r"^[A-Z][A-Za-z0-9]{1,23}$")
PFX_RX = re.compile(r"^[a-z]{3}$")
RUN_WORLD_RX = re.compile(r"^\d{4}-\d{4}-world-([a-z0-9]+)$")

TRANSLIT = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
                    ["a", "b", "v", "g", "d", "e", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o", "p", "r", "s", "t",
                     "u", "f", "kh", "ts", "ch", "sh", "sch", "", "y", "", "e", "yu", "ya"]))

STAGE_RU = {"map": "карта", "structures": "постройки", "npcs": "жители", "texts": "тексты", "mechanics": "механики",
            "fights": "бои", "story": "сюжет", "finale": "финал", "test": "проверка", "playthrough": "прохождение"}


def translit(s: str) -> str:
    return "".join(TRANSLIT.get(ch, ch) for ch in s.lower())


def suggest_ids(base: str, taken: set[str]) -> tuple[str, str, str]:
    t = re.sub(r"[^a-z0-9]", "", translit(base)) or "world"
    if not t[0].isalpha():
        t = "w" + t
    wid = t[:12]
    if len(wid) < 3:
        wid = (wid + "world")[:5]
    cand, n = wid, 2
    while cand in taken:
        cand, n = f"{wid[:10]}{n}", n + 1
    name = cand[0].upper() + cand[1:]
    cons = [c for c in cand[1:] if c.isalpha() and c not in "aeiouy"]
    pfx = (cand[0] + "".join(cons) + "xyz")[:3]
    return cand, name, pfx


class BuildsService:
    def __init__(self, ctx: Ctx, status: StatusService, jobs: JobsService, sheets: SheetsService):
        self.ctx, self.status, self.jobs, self.sheets = ctx, status, jobs, sheets
        jobs.on_finish(JobKind.BUILD, self._finish)

    # ── helpers ──
    def _runs(self) -> list[str]:
        return [os.path.basename(p) for p in self.ctx.infra.files.glob(os.path.join(self.ctx.settings.runs_dir, "*"))]

    def taken_ids(self) -> set[str]:
        return {m.group(1) for r in self._runs() if (m := RUN_WORLD_RX.match(r))}

    def suggest(self, sheet: str) -> BuildSuggestion:
        sh = self.sheets.get(sheet)
        taken = self.taken_ids()
        wid, name, pfx = suggest_ids(sh.name or sh.title, taken | set(self.ctx.settings.reserved_ids))
        return BuildSuggestion(wid, name, pfx, sorted(taken))

    def validate(self, req: BuildRequest) -> dict[str, str]:
        e: dict[str, str] = {}
        if not ID_RX.match(req.world_id):
            e["world_id"] = "id: 3–16 символов, строчные латинские буквы и цифры, начинается с буквы (напр. sadko)"
        elif req.world_id in self.ctx.settings.reserved_ids:
            e["world_id"] = f"id «{req.world_id}» занят живым или служебным сервером — выберите другой"
        if not WORLD_NAME_RX.match(req.name):
            e["name"] = "имя: латиницей с заглавной буквы, без пробелов, до 24 символов (напр. Sadko) — в сети будет «<Имя>Test»"
        if not PFX_RX.match(req.prefix):
            e["prefix"] = "префикс: ровно 3 строчные латинские буквы (напр. sdk)"
        if req.builder not in ("single", "staged"):
            e["builder"] = "одиночка (single) или пошагово (staged)"
        if not NAME_RX.match(req.sheet or ""):
            e["sheet"] = "нет такого листа"
        return e

    # ── start / stop ──
    def start(self, req: BuildRequest) -> Job:
        errors = self.validate(req)
        if errors:
            raise Invalid("Проверьте поля: " + "; ".join(errors.values()), details=errors)
        sheet = self.sheets.get(req.sheet)              # NotFound if missing
        if sheet.busy:
            raise Refused("Этот лист ещё пишется.", code="sheet_busy")
        if sheet.problems:
            raise Invalid("Лист не в формате: " + "; ".join(sheet.problems), details={"sheet": "формат"})
        self.status.ensure_bench_free()
        self.status.ensure_memory_for_strata(req.force)

        s = self.ctx.settings
        log = os.path.join(s.logs_dir, "build.log")
        st = self.ctx.infra.files.stat(log)
        offset = st.size if st else 0
        env = {"WF_BUILDER": req.builder}
        if req.play_after:
            env["WF_PLAY"] = "1"
        argv = [os.path.join(s.v7, "build-world.sh"), os.path.join(s.sheets_dir, req.sheet + ".txt"),
                req.world_id, req.name, req.prefix]
        try:
            self.ctx.infra.units.start(BUILD_UNIT, argv, cwd=s.v7, log_path=log, env=env)
        except RuntimeError as e:
            msg = str(e)
            if "busy:" in msg:
                raise Refused("Уже идёт сборка: одна за раз.", code="busy")
            raise Refused(f"build-world.sh не запустил сборку: {msg}", code="start_failed")
        params = {"sheet": req.sheet, "world_id": req.world_id, "name": req.name, "prefix": req.prefix,
                  "builder": req.builder, "play_after": req.play_after, "runs_before": self._runs_for(req.world_id)}
        job = self.jobs.add(JobKind.BUILD, BUILD_UNIT, params, log, offset)
        self.status.invalidate()
        return job

    def stop(self, job: Job) -> Job:
        if job.kind != JobKind.BUILD or not job.active:
            raise Refused("Эта сборка уже не идёт.", code="not_running")
        units = self.ctx.infra.units
        units.stop(BUILD_UNIT)
        # the job's own cleanup did not run: the build's test server stays up
        wid = job.params.get("world_id", "")
        if ID_RX.match(wid) and wid not in self.ctx.settings.reserved_ids:
            for c in self.ctx.infra.docker.containers(re.escape(f"mc-{wid}-test")):
                self.ctx.infra.shell.run(["docker", "rm", "-f", c.name], timeout=60)
        stop_model_if_idle(self.ctx, self.status)
        self._attach_run(job)
        self.jobs.mark_stopped(job, "остановлено пользователем")
        self.status.invalidate()
        return job

    # ── progress ──
    def _runs_for(self, wid: str) -> list[str]:
        return [r for r in self._runs() if (m := RUN_WORLD_RX.match(r)) and m.group(1) == wid]

    def _attach_run(self, job: Job) -> None:
        if job.run_dir:
            return
        new = sorted(set(self._runs_for(job.params.get("world_id", ""))) - set(job.params.get("runs_before", [])))
        if new:
            job.run_dir = new[-1]
            self.jobs.update(job)

    def progress(self, job_id: str) -> BuildProgress:
        job = self.jobs.get(job_id)
        if job.kind != JobKind.BUILD:
            raise NotFound("Это не сборка")
        self._attach_run(job)
        end = job.finished or self.ctx.infra.host.now()
        p = BuildProgress(job=job, stage="запуск", minutes=round((end - job.created) / 60, 1),
                          run_dir=job.run_dir)
        if not job.run_dir:
            if not job.active:
                p.stage = "не началась"
            return p
        f = self.ctx.infra.files
        R = os.path.join(self.ctx.settings.runs_dir, job.run_dir)
        if f.exists(os.path.join(R, "score.json")):
            p.stage = "готово" if not job.active else "проверка и рецензия"
            p.stage_detail = "вердикт: " + (read_verdict(f, R) or "?")
        elif f.exists(os.path.join(R, "plan.json")) or f.exists(os.path.join(R, "launched-at.txt")):
            p.stage = "сборка мира"
            p.stage_detail = "пошагово" if job.params.get("builder") == "staged" else "один строитель"
        else:
            p.stage = "план: сценарист пишет план"
            lt = os.path.join(R, "planner", "log.txt")
            if f.exists(lt):
                p.stage_detail = (f.read_text(lt).strip().splitlines() or [""])[-1]
        sl = os.path.join(R, "staged.log")
        if f.exists(sl):
            for line in f.read_text(sl).splitlines():
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                if isinstance(ev, dict) and "stage" in ev:
                    p.stages.append({k: ev.get(k) for k in ("stage", "attempt", "event", "ok", "why", "min", "t")})
            if p.stages and p.stage == "сборка мира":
                last = p.stages[-1]
                p.stage = f"сборка: {STAGE_RU.get(last['stage'], last['stage'])}"
                p.stage_detail = f"попытка {last.get('attempt') or 1}, {last.get('event') or ''}".strip(", ")
        if not job.active and job.state == JobState.STOPPED:
            p.stage = "остановлено"
        return p

    def _finish(self, job: Job) -> None:
        self._attach_run(job)
        if not job.run_dir:
            job.state, job.message = JobState.FAILED, "прогон не начался: " + (self.jobs.log_tail(job, 3) or "нет вывода")
            return
        v = read_verdict(self.ctx.infra.files, os.path.join(self.ctx.settings.runs_dir, job.run_dir))
        if v:
            job.state, job.result = JobState.DONE, v
            job.message = {"PASS": "мир собран и пройден ботом"}.get(v, f"вердикт {v}")
        else:
            job.state, job.message = JobState.FAILED, "нет score.json: " + (self.jobs.log_tail(job, 2) or "")


def read_verdict(files, run_path: str) -> str | None:
    p = os.path.join(run_path, "score.json")
    if not files.exists(p):
        return None
    try:
        return json.loads(files.read_text(p)).get("verdict")
    except ValueError:
        return None
