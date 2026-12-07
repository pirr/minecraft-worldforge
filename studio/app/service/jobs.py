"""Jobs: the life cycle queued → running → done/failed/stopped of work the studio started as systemd units.

Kept in data/jobs.json so a restart of the container loses nothing; the unit itself lives on the host.
Each kind registers a finisher that decides done/failed once its unit is gone.
"""
from __future__ import annotations

import json
import threading
import uuid
from dataclasses import asdict
from typing import Callable, Optional

from ..domain import Job, JobKind, JobState, NotFound
from .context import Ctx

KEEP = 300                  # jobs kept in the file
QUEUED_GRACE = 20.0         # seconds a fresh job may be invisible to systemd before it counts as finished


class JobsService:
    def __init__(self, ctx: Ctx):
        self.ctx = ctx
        self._lock = threading.RLock()
        self._jobs: list[Job] = self._load()
        self._finishers: dict[JobKind, Callable[[Job], None]] = {}

    # ── storage ──
    def _load(self) -> list[Job]:
        f = self.ctx.infra.files
        path = self.ctx.settings.jobs_file
        if not f.exists(path):
            return []
        try:
            raw = json.loads(f.read_text(path))
        except (ValueError, OSError):
            return []
        jobs = []
        for d in raw:
            d["kind"], d["state"] = JobKind(d["kind"]), JobState(d["state"])
            d.pop("active", None)
            jobs.append(Job(**d))
        return jobs

    def _save(self) -> None:
        data = [asdict(j) | {"kind": j.kind.value, "state": j.state.value} for j in self._jobs[-KEEP:]]
        self.ctx.infra.files.write_text(self.ctx.settings.jobs_file, json.dumps(data, ensure_ascii=False, indent=1))

    # ── API for the other services ──
    def on_finish(self, kind: JobKind, fn: Callable[[Job], None]) -> None:
        self._finishers[kind] = fn

    def add(self, kind: JobKind, unit: str, params: dict, log_path: str, log_offset: int = 0) -> Job:
        with self._lock:
            job = Job(id=uuid.uuid4().hex[:10], kind=kind, state=JobState.QUEUED, unit=unit,
                      created=self.ctx.infra.host.now(), params=params, log_path=log_path, log_offset=log_offset)
            self._jobs.append(job)
            self._save()
            return job

    def update(self, job: Job) -> None:
        with self._lock:
            self._save()

    def list(self, kind: Optional[JobKind] = None, limit: int = 50) -> list[Job]:
        with self._lock:
            js = [j for j in self._jobs if kind is None or j.kind == kind]
            return list(reversed(js))[:limit]

    def get(self, job_id: str) -> Job:
        with self._lock:
            for j in self._jobs:
                if j.id == job_id:
                    return j
        raise NotFound(f"Нет задания {job_id}")

    def active(self, kind: Optional[JobKind] = None) -> list[Job]:
        with self._lock:
            return [j for j in self._jobs if j.active and (kind is None or j.kind == kind)]

    def last_play(self, world_id: str) -> Optional[Job]:
        """The newest play job (not failed) for this world id, e.g. to know which run is on the server."""
        with self._lock:
            for j in reversed(self._jobs):
                if j.kind == JobKind.PLAY and j.params.get("world_id") == world_id and j.state != JobState.FAILED:
                    return j
        return None

    # ── life cycle ──
    def refresh(self) -> None:
        """Look at the units of the active jobs; finish the ones whose unit is gone."""
        with self._lock:
            changed = False
            now = self.ctx.infra.host.now()
            for j in self._jobs:
                if not j.active:
                    continue
                # the unit name is shared by every job of a kind: only the newest active job owns it
                newer = [k for k in self._jobs if k.unit == j.unit and k.created > j.created]
                st = None if newer else self.ctx.infra.units.state(j.unit)
                if st is not None and st.running:
                    if j.state != JobState.RUNNING:
                        j.state, changed = JobState.RUNNING, True
                    continue
                if j.state == JobState.QUEUED and not newer and now - j.created < QUEUED_GRACE:
                    continue
                j.finished = now
                fin = self._finishers.get(j.kind)
                if fin:
                    fin(j)
                if j.active:          # the finisher did not decide
                    j.state = JobState.DONE if (st and st.result == "success") else JobState.FAILED
                changed = True
            if changed:
                self._save()

    def mark_stopped(self, job: Job, message: str) -> None:
        with self._lock:
            job.state, job.finished, job.message = JobState.STOPPED, self.ctx.infra.host.now(), message
            self._save()

    # ── logs ──
    def read_log(self, job_id: str, offset: Optional[int] = None, max_bytes: int = 200_000) -> tuple[str, int]:
        """Job log from offset (absolute byte position; None = the job's start). Returns (text, next offset)."""
        j = self.get(job_id)
        start = j.log_offset if offset is None or offset < j.log_offset else offset
        return self.ctx.infra.files.read_from(j.log_path, start, max_bytes)

    def log_tail(self, job: Job, lines: int = 15) -> str:
        text, _ = self.ctx.infra.files.read_from(job.log_path, job.log_offset, 2_000_000)
        return "\n".join(text.rstrip().splitlines()[-lines:])
