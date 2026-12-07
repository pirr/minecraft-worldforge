"""Sheets: list / read / edit / delete scenario sheets in v7/sheets, and write new ones with v7/sheet-job.sh."""
from __future__ import annotations

import os
import re
import time

from ..domain import (Invalid, Job, JobKind, JobState, NewSheetRequest, NotFound, Refused, Sheet, SheetSource,
                      SheetSummary)
from .catalog import Catalog
from .context import Ctx
from .jobs import JobsService
from .status import SHEET_UNIT, StatusService

NAME_RX = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
NEED_FIELDS = ["WORLD:", "PITCH:", "SIZE:", "FINALE:", "REGION 1:", "Arrival:", "Twist:", "Side:", "Payoff:"]
STEP_RX = re.compile(r"^\s*(\d)\. .*?— (M\d+)", re.M)
MAX_STORY = 8000          # sheetgen uses the first 8000 characters of a story
MAX_BOOK = 2_000_000


def check_sheet(text: str) -> list[str]:
    """The same format check sheetgen.py uses, worded for people."""
    problems = [f"нет поля {n}" for n in NEED_FIELDS if n not in text]
    steps = STEP_RX.findall(text)
    if len(steps) < 4:
        problems.append(f"основных шагов с «— M#» найдено {len(steps)}, нужно не меньше 4")
    return problems


def sheet_title(text: str) -> str:
    m = re.search(r"^WORLD:\s*(.+?)(?:\s{2,}SOURCE:.*)?$", text, re.M)
    return m.group(1).strip() if m else ""


class SheetsService:
    def __init__(self, ctx: Ctx, status: StatusService, jobs: JobsService, catalog: Catalog):
        self.ctx, self.status, self.jobs, self.catalog = ctx, status, jobs, catalog
        jobs.on_finish(JobKind.SHEET, self._finish)

    # ── paths ──
    def _path(self, name: str, suffix: str = ".txt") -> str:
        if not NAME_RX.match(name or ""):
            raise Invalid("Имя листа: латинские буквы, цифры, - и _ (до 48 символов)", details={"name": "формат"})
        return os.path.join(self.ctx.settings.sheets_dir, name + suffix)

    def _busy_names(self) -> set[str]:
        return {j.params.get("name") for j in self.jobs.active(JobKind.SHEET)}

    # ── read ──
    def list(self) -> list[SheetSummary]:
        f = self.ctx.infra.files
        busy = self._busy_names()
        out = []
        for p in f.glob(os.path.join(self.ctx.settings.sheets_dir, "*.txt")):
            base = os.path.basename(p)
            if base.endswith(".digest.txt"):
                continue
            name = base[:-4]
            if not NAME_RX.match(name):
                continue
            st = f.stat(p)
            text = f.read_text(p, limit=20000)
            out.append(SheetSummary(name, sheet_title(text), st.size, st.modified,
                                    sorted({m for _, m in STEP_RX.findall(text)}, key=lambda m: int(m[1:])),
                                    f.exists(self._path(name, ".digest.txt")), name in busy))
        # sheets being written (no file yet) show up too
        for n in busy - {s.name for s in out}:
            out.append(SheetSummary(n, "(пишется…)", 0, self.ctx.infra.host.now(), [], False, True))
        return sorted(out, key=lambda s: -s.modified)

    def get(self, name: str) -> Sheet:
        f = self.ctx.infra.files
        p = self._path(name)
        st = f.stat(p)
        if not st:
            raise NotFound(f"Нет листа «{name}»")
        text = f.read_text(p)
        dp = self._path(name, ".digest.txt")
        digest = f.read_text(dp) if f.exists(dp) else None
        return Sheet(name, sheet_title(text), st.size, st.modified,
                     sorted({m for _, m in STEP_RX.findall(text)}, key=lambda m: int(m[1:])),
                     digest is not None, name in self._busy_names(), text=text, digest=digest,
                     problems=check_sheet(text))

    # ── write ──
    def save(self, name: str, text: str, create: bool = False) -> Sheet:
        p = self._path(name)
        if name in self._busy_names():
            raise Refused("Этот лист сейчас пишет модель — правка после окончания.", code="sheet_busy")
        exists = self.ctx.infra.files.exists(p)
        if create and exists:
            raise Invalid(f"Лист «{name}» уже есть", details={"name": "занято"})
        if not create and not exists:
            raise NotFound(f"Нет листа «{name}»")
        if not text.strip():
            raise Invalid("Пустой лист", details={"text": "пусто"})
        if len(text) > 200_000:
            raise Invalid("Лист слишком длинный", details={"text": "больше 200 000 символов"})
        self.ctx.infra.files.write_text(p, text if text.endswith("\n") else text + "\n")
        return self.get(name)

    def delete(self, name: str) -> None:
        p = self._path(name)
        if name in self._busy_names():
            raise Refused("Этот лист сейчас пишет модель — удалить можно после окончания.", code="sheet_busy")
        builds = [j for j in self.jobs.active(JobKind.BUILD) if j.params.get("sheet") == name]
        if builds:
            raise Refused("По этому листу сейчас собирается мир.", code="sheet_busy")
        f = self.ctx.infra.files
        if not f.exists(p):
            raise NotFound(f"Нет листа «{name}»")
        for suffix in (".txt", ".json", ".digest.txt"):
            f.delete(self._path(name, suffix))

    # ── new sheet by the model ──
    def create(self, req: NewSheetRequest) -> Job:
        s = self.ctx.settings
        f = self.ctx.infra.files
        p = self._path(req.name)
        errors: dict[str, str] = {}
        if f.exists(p) or req.name in self._busy_names():
            errors["name"] = "лист с таким именем уже есть"
        mechs = [m.strip().upper() for m in req.mechanics if m.strip()]
        unknown = [m for m in mechs if m not in self.catalog.mechanic_ids()]
        if unknown:
            errors["mechanics"] = "неизвестные механики: " + ", ".join(unknown)
        if req.source == SheetSource.TALE:
            tales = self.catalog.tales()
            if req.tale_index is None or not 0 <= req.tale_index < len(tales):
                errors["tale_index"] = "выберите сказку из списка"
        else:
            text = (req.text or "").strip()
            limit = MAX_STORY * 4 if req.source == SheetSource.STORY else MAX_BOOK
            if len(text) < 200:
                errors["text"] = "текст слишком короткий (нужно хотя бы 200 символов)"
            elif len(text) > limit:
                errors["text"] = f"текст слишком длинный (больше {limit} символов)"
        if req.episode and req.source != SheetSource.BOOK:
            errors["episode"] = "эпизод — только для книги"
        if errors:
            raise Invalid("Проверьте поля: " + "; ".join(errors.values()), details=errors)

        self.status.ensure_bench_free()
        self.status.ensure_memory_for_strata(req.force)

        stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(self.ctx.infra.host.now()))
        argv = [os.path.join(s.v7, "sheet-job.sh"), p, req.source.value]
        if req.source == SheetSource.TALE:
            argv.append(str(req.tale_index))
        else:
            src = os.path.join(s.uploads_dir, f"{req.name}-{stamp}.{req.source.value}.txt")
            f.write_text(src, req.text.strip() + "\n")
            argv.append(src)
        argv.append(",".join(mechs))
        if req.source == SheetSource.BOOK:
            argv.append(req.episode or "")
        log = os.path.join(s.logs_dir, f"sheet-{req.name}-{stamp}.log")
        f.write_text(log, "")
        params = {"name": req.name, "source": req.source.value, "tale_index": req.tale_index,
                  "mechanics": mechs, "episode": req.episode}
        try:
            self.ctx.infra.units.start(SHEET_UNIT, argv, cwd=s.v7, log_path=log)
        except RuntimeError as e:
            raise Refused(f"Не удалось запустить задание: {e}", code="start_failed")
        job = self.jobs.add(JobKind.SHEET, SHEET_UNIT, params, log)
        self.status.invalidate()
        return job

    def stop(self, job: Job) -> Job:
        if job.kind != JobKind.SHEET or not job.active:
            raise Refused("Это задание уже не идёт.", code="not_running")
        self.ctx.infra.units.stop(SHEET_UNIT)
        stop_model_if_idle(self.ctx, self.status)
        self.jobs.mark_stopped(job, "остановлено пользователем")
        self.status.invalidate()
        return job

    def _finish(self, job: Job) -> None:
        tail = self.jobs.log_tail(job, 40)
        name = job.params.get("name", "")
        ok = re.search(r"== .* done rc=0\s*$", tail, re.M) is not None
        if ok and self.ctx.infra.files.exists(self._path(name)):
            job.state, job.result = JobState.DONE, name
            problems = check_sheet(self.ctx.infra.files.read_text(self._path(name)))
            job.message = "лист готов" + (" (замечания: " + "; ".join(problems) + ")" if problems else "")
        else:
            job.state = JobState.FAILED
            job.message = "лист не получился: " + (tail.splitlines()[-1] if tail else "нет вывода")


def stop_model_if_idle(ctx: Ctx, status: StatusService) -> None:
    """After stopping our job: the model server off (WF_LLM_STOP in .env), unless another job still uses it."""
    cmd = os.environ.get("WF_LLM_STOP")
    if not cmd or any(u.kind.value in ("build", "sheet") for u in status.active_units()):
        return
    ctx.infra.shell.run(["bash", "-c", cmd], timeout=120)
