"""Domain models shared by all layers (service produces them, api serialises them, ui reads the JSON).

No I/O here and no knowledge of HTTP, systemd or docker: plain dataclasses and the errors services raise.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import Enum
from typing import Any, Optional


# ── errors (service → api maps them to HTTP codes) ──────────────────────────────────────────────

class DomainError(Exception):
    """Base: a message for a person (Russian), plus a stable code for programs (TUI)."""

    code = "error"

    def __init__(self, message: str, code: str | None = None, details: dict | None = None):
        super().__init__(message)
        self.message = message
        if code:
            self.code = code
        self.details = details or {}


class NotFound(DomainError):
    code = "not_found"


class Invalid(DomainError):
    """Bad input; details = {field: message}."""

    code = "invalid"


class Refused(DomainError):
    """The action is valid but not allowed right now (bench busy, low memory, players online...)."""

    code = "refused"


# ── host / status ───────────────────────────────────────────────────────────────────────────────

class UnitKind(str, Enum):
    BUILD = "build"      # pibench-world: a studio world build
    SHEET = "sheet"      # pibench-sheet: a sheet being written
    PLAY = "play"        # worldstudio-play: putting a world on the play server
    BENCH = "bench"      # (unused: other background jobs)


@dataclass
class ActiveUnit:
    name: str
    kind: UnitKind
    description: str = ""
    what: str = ""                    # short: the script it runs (queue-v7b.sh, run-v7.sh …)
    since: Optional[float] = None     # unix time it started
    run_dir: Optional[str] = None     # the bench run in progress (runs/<dir> without score.json, started after it)
    job_id: Optional[str] = None      # the studio job that owns it, if any
    stage: str = ""                   # builds: where it is now (as on a build's page), also for builds started elsewhere
    stage_detail: str = ""
    now: str = ""                     # builds: the running agent's last action


@dataclass
class GpuStatus:
    used_mb: int
    util_pct: int
    temp_c: Optional[float] = None
    total_mb: Optional[int] = None


@dataclass
class CpuStatus:
    util_pct: Optional[float]          # over the time since the previous status (None on the very first sample)
    cores: int
    temp_c: Optional[float] = None     # package temperature (k10temp Tctl / coretemp Package)
    model: str = ""


@dataclass
class StrataStatus:
    running: bool
    state: str = ""          # docker status line, e.g. "Up 3 minutes (healthy)"


@dataclass
class PlayServer:
    running: bool
    container: Optional[str] = None
    world_id: Optional[str] = None     # id of the world inside (container mc-<id>play-test)
    state: str = ""                    # docker state: running / exited / ...
    run_dir: Optional[str] = None      # the run it was started from (if started by the studio)
    port: int = 19742
    lan_name: Optional[str] = None


@dataclass
class HostStatus:
    units: list[ActiveUnit]
    bench_busy: bool                   # any pibench-* except *gpuwatch* is active
    busy_reason: Optional[str]         # human sentence why builds/sheets cannot start, or None
    strata: StrataStatus
    mem_total_mb: int
    mem_available_mb: int
    gpu: Optional[GpuStatus]
    play: PlayServer
    cpu: Optional[CpuStatus] = None
    active_jobs: list["Job"] = field(default_factory=list)


# ── catalog ─────────────────────────────────────────────────────────────────────────────────────

@dataclass
class Mechanic:
    id: str
    name: str            # Russian label
    name_en: str
    family: str


@dataclass
class Tale:
    index: int
    title: str
    gist: str


# ── sheets ──────────────────────────────────────────────────────────────────────────────────────

@dataclass
class SheetSummary:
    name: str                 # file stem in v7/sheets
    title: str                # WORLD: line
    size: int
    modified: float
    mechanics: list[str]
    has_digest: bool
    busy: bool = False        # a running job writes this sheet


@dataclass
class Sheet(SheetSummary):
    text: str = ""
    digest: Optional[str] = None
    problems: list[str] = field(default_factory=list)   # format check (missing fields...)


class SheetSource(str, Enum):
    TALE = "tale"
    STORY = "story"
    BOOK = "book"


@dataclass
class NewSheetRequest:
    name: str
    source: SheetSource
    tale_index: Optional[int] = None
    text: Optional[str] = None          # story / book text
    episode: Optional[str] = None       # book only
    mechanics: list[str] = field(default_factory=list)
    force: bool = False                 # ignore the low-memory warning


# ── jobs ────────────────────────────────────────────────────────────────────────────────────────

class JobKind(str, Enum):
    SHEET = "sheet"
    BUILD = "build"
    PLAY = "play"


class JobState(str, Enum):
    QUEUED = "queued"        # asked to start, unit not seen yet
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"
    STOPPED = "stopped"      # stopped by the user


@dataclass
class Job:
    id: str
    kind: JobKind
    state: JobState
    unit: str
    created: float
    params: dict[str, Any]
    log_path: str
    log_offset: int = 0                  # where this job's part of a shared log starts
    finished: Optional[float] = None
    result: Optional[str] = None         # verdict for builds, sheet name for sheets, short text otherwise
    run_dir: Optional[str] = None        # builds: runs/<dir> once it exists
    message: Optional[str] = None        # why it failed / what happened

    @property
    def active(self) -> bool:
        return self.state in (JobState.QUEUED, JobState.RUNNING)


@dataclass
class BuildProgress:
    job: Optional[Job]         # None: a build the studio did not start
    stage: str                 # Russian, e.g. "план", "сборка: map", "проверка"
    stage_detail: str = ""
    minutes: float = 0.0
    run_dir: Optional[str] = None
    stages: list[dict] = field(default_factory=list)   # staged.log events (builder=staged)
    now: str = ""              # what the running agent did last, e.g. "команда: node tools/worldkit/lint.mjs …"
    now_ago: Optional[float] = None    # minutes since that action
    timeline: list[dict] = field(default_factory=list)  # build phases from the job log: {t, text}


@dataclass
class BuildRequest:
    sheet: str
    world_id: str
    name: str
    prefix: str
    builder: str = "single"     # single | staged
    play_after: bool = False
    force: bool = False


@dataclass
class BuildSuggestion:
    world_id: str
    name: str
    prefix: str
    taken_ids: list[str]


# ── worlds (runs) ───────────────────────────────────────────────────────────────────────────────

@dataclass
class RunSummary:
    dir: str
    date: str                  # "2026-12-06 17:39"
    title: str
    world_id: Optional[str]    # for studio builds (…-world-<id>)
    studio: bool               # built by make-world (vs. a bench run)
    verdict: str
    minutes: Optional[float]
    playable: bool             # has world.tar.gz
    review_score: Optional[float] = None


@dataclass
class PlanStep:
    id: str
    sheet: str
    mechanic: str
    mechanic_name: str
    short: str
    story: str = ""
    needs_two: bool = False
    reward: Optional[str] = None


@dataclass
class Review:
    file: str
    creativity: Optional[int]
    creativity_why: str
    verdict: str
    mean_step: Optional[float]
    steps: list[dict]          # {id, total, why}
    issues: list[dict]         # {severity, stage, what, fix}


@dataclass
class RunDetail(RunSummary):
    pitch: str = ""
    checks: dict = field(default_factory=dict)
    steps: list[PlanStep] = field(default_factory=list)
    riddles: list[dict] = field(default_factory=list)
    twist: Optional[dict] = None
    side: list[dict] = field(default_factory=list)
    finale: Optional[dict] = None
    reviews: list[Review] = field(default_factory=list)
    sheet_text: Optional[str] = None


@dataclass
class OnlinePlayers:
    count: int
    names: list[str]
    known: bool = True         # False when the server did not answer


@dataclass
class ExperimentBuild:
    n: int
    sheet: str                        # the sheet's file name, e.g. koschei.txt
    world_id: str
    settings: str = ""                # the plan line's VAR=value settings
    state: str = "waiting"            # waiting / running / done / not run
    verdict: str = ""                 # done: PASS, BUILDS, BROKEN...
    run_dir: str = ""


@dataclass
class Experiment:
    """The experiment of the "queue" job (./wf queue, pipeline/queue.sh) and the ones waiting after it."""
    name: str = ""
    running: bool = False
    since: Optional[float] = None
    builds: list[ExperimentBuild] = field(default_factory=list)
    next: list[str] = field(default_factory=list)
    next_info: list[dict] = field(default_factory=list)   # per waiting experiment: {name, builds, sheets}


def to_dict(obj: Any) -> Any:
    """Dataclass → JSON-ready dict (enums as their values)."""
    if hasattr(obj, "__dataclass_fields__"):
        d = asdict(obj)
        if isinstance(obj, Job):
            d["active"] = obj.active
        return _plain(d)
    if isinstance(obj, list):
        return [to_dict(x) for x in obj]
    return _plain(obj)


def _plain(v: Any) -> Any:
    if isinstance(v, Enum):
        return v.value
    if isinstance(v, dict):
        return {k: _plain(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_plain(x) for x in v]
    return v
