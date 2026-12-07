"""Status: what runs on the host, and the rules "may a sheet/build start now?"."""
from __future__ import annotations

import re
import threading
from typing import Optional

from ..domain import (ActiveUnit, CpuStatus, GpuStatus, HostStatus, NotFound, PlayServer, Refused, StrataStatus,
                      UnitKind)
from .context import Ctx

BUILD_UNIT = "build"     # job names of pipeline/lib/bg.sh (the same as ./wf build/sheet --bg)
SHEET_UNIT = "sheet"
PLAY_UNIT = "play"
QUEUE_UNIT = "queue"     # ./wf queue: an experiment (a series of builds); the studio shows it, never stops it
PLAY_CONTAINER_RX = r"mc-[a-z0-9]+play-test"


def classify(name: str) -> Optional[UnitKind]:
    """None = ignored (gpu watchdogs, unrelated units)."""
    return {PLAY_UNIT: UnitKind.PLAY, BUILD_UNIT: UnitKind.BUILD, SHEET_UNIT: UnitKind.SHEET, QUEUE_UNIT: UnitKind.BENCH}.get(name)


def short_what(description: str) -> str:
    """The script a unit runs, from its command line: '…/v7/queue-v7b.sh >>…' → 'queue-v7b.sh'."""
    m = re.findall(r"([\w.-]+\.(?:sh|py|mjs))\b", description)
    return m[0] if m else description[:60]


def busy_sentence(units: list[ActiveUnit]) -> Optional[str]:
    for kinds, text in (
        ({UnitKind.BENCH}, "Идёт эксперимент ({names}): сборки и листы ждут его окончания (./wf jobs)."),
        ({UnitKind.BUILD}, "Уже собирается мир ({names}): одна сборка за раз."),
        ({UnitKind.SHEET}, "Сейчас пишется лист ({names}): дождитесь его."),
    ):
        hit = [u.name for u in units if u.kind in kinds]
        if hit:
            return text.format(names=", ".join(hit))
    return None


class StatusService:
    def __init__(self, ctx: Ctx, jobs=None):
        self.ctx = ctx
        self.jobs = jobs           # JobsService, set by the wiring (for active_jobs)
        self.worlds = None         # WorldsService, set by the wiring (the run a unit is building)
        self.builds = None         # BuildsService, set by the wiring (where a build unit is)
        self._cache: tuple[float, HostStatus] | None = None
        self._lock = threading.Lock()

    # ── parts ──
    def active_units(self, details: bool = False) -> list[ActiveUnit]:
        """details: also when each started, its studio job and the run in progress (a few more systemctl calls)."""
        units = self.ctx.infra.units
        out = []
        for pattern in (BUILD_UNIT, SHEET_UNIT, PLAY_UNIT, QUEUE_UNIT):
            for u in units.list_active(pattern):
                kind = classify(u.name)
                if kind is None:
                    continue
                a = ActiveUnit(u.name, kind, u.description, short_what(u.description))
                if details:
                    st = units.state(u.name)
                    a.since = st.since if st else None
                    job = next((j for j in (self.jobs.active() if self.jobs else []) if j.unit == u.name), None)
                    if job:
                        a.job_id, a.run_dir = job.id, job.run_dir
                    if not a.run_dir and a.since and self.worlds and kind in (UnitKind.BENCH, UnitKind.BUILD):
                        a.run_dir = self.worlds.run_in_progress(a.since)
                    if kind in (UnitKind.BUILD, UnitKind.BENCH) and a.run_dir and self.builds:  # a build, or an experiment's build
                        try:
                            bp = self.builds.progress(a.job_id) if a.job_id else self.builds.run_progress(a.run_dir)
                            a.stage, a.stage_detail, a.now = bp.stage, bp.stage_detail, bp.now
                        except (OSError, ValueError, NotFound):
                            pass
                out.append(a)
        return out

    def strata(self) -> StrataStatus:
        """The configured model (no network call: the status is polled every few seconds)."""
        return StrataStatus(False, self.ctx.settings.model_label)

    def play_server(self) -> PlayServer:
        port = self.ctx.settings.play_port
        cs = self.ctx.infra.docker.containers(PLAY_CONTAINER_RX)
        if not cs:
            return PlayServer(False, port=port)
        c = next((c for c in cs if c.state == "running"), cs[0])
        wid = c.name[len("mc-"):-len("play-test")]
        j = self.jobs.last_play(wid) if self.jobs else None
        return PlayServer(c.state == "running", c.name, wid, c.state, j.params.get("run") if j else None, port,
                          j.params.get("lan_name") if j else None)

    # ── whole status (cached: the UI polls every few seconds, docker/systemctl/nvidia-smi are not free) ──
    def get(self, fresh: bool = False) -> HostStatus:
        now = self.ctx.infra.host.now()
        with self._lock:
            if not fresh and self._cache and now - self._cache[0] < self.ctx.settings.status_ttl:
                return self._cache[1]
            if self.jobs:
                self.jobs.refresh()
            units = self.active_units(details=True)
            total, avail = self.ctx.infra.host.memory_mb()
            g = self.ctx.infra.host.gpu()
            c = self.ctx.infra.host.cpu()
            st = HostStatus(
                units=units,
                bench_busy=any(u.kind in (UnitKind.BENCH, UnitKind.BUILD, UnitKind.SHEET) for u in units),
                busy_reason=busy_sentence(units),
                strata=self.strata(),
                mem_total_mb=total, mem_available_mb=avail,
                gpu=GpuStatus(*g) if g else None,
                play=self.play_server(),
                cpu=CpuStatus(*c) if c else None,
                active_jobs=self.jobs.active() if self.jobs else [],
            )
            self._cache = (now, st)
            return st

    def invalidate(self) -> None:
        with self._lock:
            self._cache = None

    # ── rules ──
    def ensure_bench_free(self) -> None:
        """Sheets and builds: one job at a time."""
        reason = busy_sentence(self.active_units())
        if reason:
            raise Refused(reason, code="busy")

    def ensure_memory_for_strata(self, force: bool) -> None:
        if force:
            return
        need = self.ctx.settings.min_mem_model_mb
        if not need:
            return
        _, avail = self.ctx.infra.host.memory_mb()
        if avail < need:
            raise Refused(f"Мало свободной памяти: {avail / 1024:.1f} ГБ, а модели нужно около {need / 1024:.0f} ГБ "
                          "(WF_MIN_FREE_MB). Закройте тяжёлые программы или запустите всё равно.",
                          code="low_memory", details={"available_mb": avail, "need_mb": need})
