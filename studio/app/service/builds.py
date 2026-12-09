"""Builds: a world from a sheet with pipeline/build-world.sh (background job "build"), its progress, and stopping it."""
from __future__ import annotations

import json
import os
import re
from datetime import datetime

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

MARK_RX = re.compile(r"^== (\d\d:\d\d:\d\d) (.+)$", re.M)
CHECK_RX = re.compile(r"^===== (.+?) \(\d\d:\d\d:\d\d\)$", re.M)
AGENT_DIR_RX = re.compile(r"^(.+)-(\d+)$")
CHECK_RU = {"lint": "lint мира", "geocheck": "геометрия: маршруты и высоты", "lines": "размер скриптов",
            "testserver": "запуск чистого тестового сервера", "build log": "журнал сервера: ошибки постройки",
            "bot": "бот заходит на сервер", "selftest": "selftest мира",
            "agent playthrough (one bot)": "бот проходит мир по сценарию", "state after": "где остановился бот",
            "reset": "сброс мира и повторный selftest", "cleanup": "уборка"}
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
        """Where the build is now. The phases come from the "== HH:MM:SS <phase>" lines build-world.sh writes to the
        job log; inside a phase, from the run folder: the stage agent running (stages/<label>-<n>/, events.jsonl),
        its last tool call (session/*.jsonl), the section of the independent check (review-auto.txt)."""
        job = self.jobs.get(job_id)
        if job.kind != JobKind.BUILD:
            raise NotFound("Это не сборка")
        self._attach_run(job)
        end = job.finished or self.ctx.infra.host.now()
        p = BuildProgress(job=job, stage="запуск", minutes=round((end - job.created) / 60, 1),
                          run_dir=job.run_dir)
        text, _ = self.ctx.infra.files.read_from(job.log_path, job.log_offset, 2_000_000)
        marks = [(m.group(1), m.group(2)) for m in MARK_RX.finditer(text)]
        if not job.run_dir:
            p.timeline = [{"t": t, "text": phase_ru(m)} for t, m in marks]
            if not job.active:
                p.stage = "не началась"
            return p
        R = os.path.join(self.ctx.settings.runs_dir, job.run_dir)
        self._fill(p, R, marks, job.params.get("builder") == "staged")
        if p.stage == "готово" and job.active and job.params.get("play_after"):
            p.stage = "запуск игрового сервера"
        if not job.active:
            p.now, p.now_ago = "", None
            if job.state == JobState.STOPPED:
                p.stage = "остановлено"
            elif p.stage != "готово":
                v = read_verdict(self.ctx.infra.files, R)
                p.stage, p.stage_detail = ("готово", "вердикт: " + v) if v else ("прервано", "на этапе: " + p.stage)
        return p

    def run_progress(self, run_dir: str) -> BuildProgress:
        """Where a build is that the studio did not start (./wf build in a terminal, a queue): only its run folder."""
        R = os.path.join(self.ctx.settings.runs_dir, run_dir)
        p = BuildProgress(job=None, stage="запуск", run_dir=run_dir)
        variant = self.ctx.infra.files.read_text(os.path.join(R, "variant.txt")).strip() \
            if self.ctx.infra.files.exists(os.path.join(R, "variant.txt")) else ""
        self._fill(p, R, [], variant == "staged")
        return p

    def _fill(self, p: BuildProgress, R: str, marks: list[tuple[str, str]], staged: bool) -> None:
        f = self.ctx.infra.files
        if not marks:       # a build started outside the studio: build-world.sh also keeps its phases in the run
            ph = os.path.join(R, "phases.txt")
            marks = [(m.group(1), m.group(2)) for m in MARK_RX.finditer(f.read_text(ph))] if f.exists(ph) else []
        p.timeline = [{"t": t, "text": phase_ru(m)} for t, m in marks]
        if any(m.startswith("builder (staged)") for _, m in marks):
            staged = True
        p.stages = [{k: ev.get(k) for k in ("stage", "attempt", "event", "ok", "why", "min", "t")}
                    for ev in self._events(R) if "stage" in ev]
        last = marks[-1][1] if marks else self._phase_from_files(R)
        if last.startswith(("planner", "plan ok", "reviewer: checking the plan")):
            p.stage, p.stage_detail = "план", phase_ru(last)
            if last.startswith("planner: writing") or last.startswith("planner: fixing"):
                self._agent_now(p, os.path.join(R, "planner"))
        elif last.startswith("builder"):
            self._building(p, R, staged)
        elif last.startswith("reviewer: checking the world"):
            self._reviewing(p, R, staged)
        elif last.startswith("done"):
            p.stage, p.stage_detail = "готово", "вердикт: " + (read_verdict(f, R) or "?")

    def _phase_from_files(self, R: str) -> str:
        """A run of an older build-world.sh (no phases.txt): its phase from the files it has written."""
        f = self.ctx.infra.files
        has = lambda n: f.exists(os.path.join(R, n))
        if has("review.log") or has("review-fix.jsonl") or has("review-world-1.json"):
            return "reviewer: checking the world"
        if has("launched-at.txt"):
            return "builder"
        if has("plan.json"):
            return "reviewer: checking the plan" if has("plan-before-review.json") else "plan ok"
        return "planner: writing the plan"

    # ── progress: parts ──
    def _events(self, base: str) -> list[dict]:
        """staged.py's events of a run (or of its review fix in <run>/fix)."""
        f = self.ctx.infra.files
        return self._events_file(next((os.path.join(base, n) for n in ("events.jsonl", "staged.log")
                                       if f.exists(os.path.join(base, n))), ""))

    def _check(self, p: BuildProgress, R: str, title: str) -> bool:
        """The independent check (score.sh) is running: which of its sections."""
        f = self.ctx.infra.files
        ra = os.path.join(R, "review-auto.txt")
        if not f.exists(ra):
            return False
        secs = CHECK_RX.findall(f.read_text(ra))
        p.stage = title
        p.stage_detail = CHECK_RU.get(secs[-1], secs[-1]) if secs else "подготовка: архив мира, исходные инструменты"
        if secs and secs[-1] == "cleanup":
            p.stage_detail = "итог: покрытие листа и плана, вердикт"
        return True

    def _building(self, p: BuildProgress, R: str, staged: bool) -> None:
        f = self.ctx.infra.files
        p.stage = "сборка мира"
        if f.exists(os.path.join(R, "exit-code.txt")) or f.exists(os.path.join(R, "review-auto.txt")):
            if not self._check(p, R, "независимая проверка"):
                p.stage, p.stage_detail = "независимая проверка", "подготовка"
            return
        if staged:
            self._staged_now(p, R, "сборка")
        else:
            p.stage_detail = "один строитель пишет весь мир" + self._since(os.path.join(R, "launched-at.txt"))
            self._agent_now(p, R)

    def _reviewing(self, p: BuildProgress, R: str, staged: bool) -> None:
        f = self.ctx.infra.files
        ev = [e.get("event") for e in self._events_file(os.path.join(R, "review-fix.jsonl"))]
        p.stage = "рецензия мира"
        if not ev:
            p.stage_detail = "рецензент читает мир и ставит оценки"
        elif ev[-1] == "no fix needed":
            p.stage_detail = "правок не нужно, завершение"
        elif ev[-1] == "staged fix":
            self._staged_now(p, os.path.join(R, "fix"), "доработка по рецензии")
        elif ev[-1] == "fix agents done":
            if not self._check(p, R, "повторная проверка после доработки"):
                p.stage, p.stage_detail = "повторная проверка после доработки", "подготовка"
        elif ev[-1] == "rolled back":
            p.stage_detail = "доработка ухудшила мир — возвращён мир до неё"
        elif ev[-1] == "rescored":
            p.stage_detail = "рецензент читает мир после доработки"
        else:
            p.stage_detail = "завершение"
        if not ev and f.exists(os.path.join(R, "review-fix", "session")):
            p.stage, p.stage_detail = "доработка по рецензии", "строитель исправляет замечания"
            self._agent_now(p, os.path.join(R, "review-fix"))

    def _events_file(self, path: str) -> list[dict]:
        f = self.ctx.infra.files
        out = []
        for line in (f.read_text(path).splitlines() if path and f.exists(path) else []):
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            if isinstance(ev, dict):
                out.append(ev)
        return out

    def _staged_now(self, p: BuildProgress, base: str, title: str) -> None:
        """The staged builder: the newest stages/<label>-<n>/ is the agent of now; events.jsonl says if it ended."""
        f = self.ctx.infra.files
        events = self._events(base)
        sd = os.path.join(base, "stages")
        cur = None
        for d in f.listdir(sd):
            m = AGENT_DIR_RX.match(d)
            st = f.stat(os.path.join(sd, d, "prompt.txt")) if m else None
            if st and (cur is None or st.modified > cur[2]):
                cur = (m.group(1), int(m.group(2)), st.modified, os.path.join(sd, d))
        p.stage = title
        if events and events[-1].get("event") in ("DONE", "STOP", "final verify", "TOTAL TIME CAP"):
            p.stage_detail = "стадии закончены, итоги"
            return
        if cur is None:
            p.stage_detail = "мир из шаблона"
            return
        label, n, t0, d = cur
        p.stage = f"{title}: {stage_label_ru(label)}"
        ended = any(e.get("stage") == label and e.get("attempt") == n and e.get("event") == "agent end" for e in events)
        if not ended:
            mins = max(0, round((self.ctx.infra.host.now() - t0) / 60))
            p.stage_detail = f"попытка {n}, агент работает {mins} мин"
            self._agent_now(p, d)
            return
        last = events[-1] if events else {}
        if last.get("event") == "agent end":
            p.stage_detail = f"попытка {n}: проверка этапа (lint, сверка с планом" + ("; бот проходит шаг на сервере)" if label.startswith("step") else ")")
        elif last.get("ok") or (last.get("event") or "").startswith("stage failed"):
            p.stage = f"{title}: итоговая проверка"
            p.stage_detail = "весь мир на тестовом сервере (verify.sh, бот проходит до победы)"
        else:
            p.stage_detail = f"попытка {n}: {last.get('event', '')}"

    def _since(self, path: str) -> str:
        st = self.ctx.infra.files.stat(path)
        return f", {max(0, round((self.ctx.infra.host.now() - st.modified) / 60))} мин" if st else ""

    def _agent_now(self, p: BuildProgress, agent_dir: str) -> None:
        """The last tool call in the agent's session (pi writes session/*.jsonl as it goes)."""
        f = self.ctx.infra.files
        sess = f.glob(os.path.join(agent_dir, "session", "*.jsonl"))
        if not sess:
            p.now = "агент запускается"
            return
        path = max(sess, key=lambda s: (f.stat(s).modified if f.stat(s) else 0))
        st = f.stat(path)
        text, _ = f.read_from(path, max(0, (st.size if st else 0) - 400_000), 400_000)
        for line in reversed(text.splitlines()):
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            msg = ev.get("message") if isinstance(ev, dict) else None
            if not isinstance(msg, dict) or msg.get("role") != "assistant":
                continue
            calls = [c for c in (msg.get("content") or []) if isinstance(c, dict) and c.get("type") == "toolCall"]
            p.now = describe_call(calls[-1]) if calls else "агент думает / пишет ответ"
            ts = ev.get("timestamp")
            try:
                p.now_ago = round((self.ctx.infra.host.now() - datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()) / 60, 1)
            except (AttributeError, ValueError):
                p.now_ago = None
            return
        p.now = "агент читает задание"

    def _finish(self, job: Job) -> None:
        self._attach_run(job)
        if not job.run_dir:
            job.state, job.message = JobState.FAILED, "прогон не начался: " + (self.jobs.log_tail(job, 3) or "нет вывода")
            return
        v = read_verdict(self.ctx.infra.files, os.path.join(self.ctx.settings.runs_dir, job.run_dir))
        if v:
            job.state, job.result = JobState.DONE, v
            job.message = {"PASS": "мир собран и пройден ботом", "PASS-SIMPLIFIED": "мир собран и пройден ботом (часть шагов упрощена)"}.get(v, f"вердикт {v}")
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


def phase_ru(m: str) -> str:
    """A "== <time> <phase>" line of build-world.sh in Russian."""
    if m.startswith("planner: writing"):
        return "сценарист пишет план"
    if (x := re.match(r"planner: fixing the plan \(try (\d+)\)", m)):
        return f"сценарист исправляет план (попытка {x.group(1)})"
    if (x := re.match(r"plan ok in (\d+) s", m)):
        return f"план прошёл проверку за {round(int(x.group(1)) / 60)} мин"
    if m.startswith("reviewer: checking the plan"):
        return "рецензент читает план"
    if (x := re.match(r"builder \((\w+)\)", m)):
        return "сборка мира: " + ("пошагово" if x.group(1) == "staged" else "один строитель")
    if m.startswith("reviewer: checking the world"):
        return "рецензия мира (и доработка, если нужна)"
    if (x := re.match(r"done: verdict (\S+)", m)):
        return f"готово: вердикт {x.group(1)}"
    return m


def stage_label_ru(label: str) -> str:
    """staged.py labels: map, structures, story, step02-zvon, fights, texts, step02-zvon-to-structures."""
    to_struct = label.endswith("-to-structures")
    base = label[: -len("-to-structures")] if to_struct else label
    if (m := re.match(r"^step(\d+)-(.+)$", base)):
        name = f"шаг {int(m.group(1)) + 1} «{m.group(2)}»"
    else:
        name = STAGE_RU.get(base, base)
    return name + (" → правка построек" if to_struct else "")


def describe_call(c: dict) -> str:
    """A tool call of the agent in a few words."""
    name, args = c.get("name") or "?", c.get("arguments") or {}
    if name == "bash":
        cmd = re.sub(r"^cd \S+\s*(?:;|&&)\s*", "", str(args.get("command") or "")).strip().replace("\n", " ")
        return "команда: " + (cmd[:160] + "…" if len(cmd) > 160 else cmd)
    path = args.get("path") or args.get("file_path") or ""
    verb = {"read": "читает", "write": "пишет", "edit": "правит"}.get(name, name)
    return f"{verb} {os.path.basename(str(path))}".strip()
