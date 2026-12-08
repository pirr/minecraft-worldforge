"""Paths and limits. Read from the environment once (the repo's .env via pipeline/lib/wfenv.py); services get a
Settings object (tests build their own)."""
from __future__ import annotations

import os
import sys
from dataclasses import dataclass, field

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


@dataclass
class Settings:
    bench: str                                 # <repo>/pipeline: the scripts (build-world.sh, sheet-job.sh, play-world.sh, sheets/)
    data: str                                  # <WF_HOME>/studio: jobs.json, uploads
    runs: str = ""                             # <repo>/runs (default: <bench>/runs, for tests)
    sheets: str = ""                           # <repo>/sheets (default: <bench>/sheets-user, for tests)
    logs: str = ""                             # <WF_HOME>/logs: job logs (the same files ./wf log follows)
    jobs: str = ""                             # <WF_HOME>/jobs: pipeline/lib/bg.sh job state (default: <data>/jobs, for tests)
    play_port: int = 19742
    min_mem_model_mb: int = 0                  # free RAM wanted before a sheet/build starts (0 = no check; set for a local model)
    min_mem_play_mb: int = 1500                # play-world.sh refuses below this
    status_ttl: float = 2.5                    # status is recomputed at most this often
    model_label: str = ""                      # "<provider>: <builder model>" for the status line
    # world ids that would collide with the framework's own containers and folders
    reserved_ids: tuple[str, ...] = ("slot", "plan", "play", "test", "worldforge", "template", "tpl")
    extra_roots: list[str] = field(default_factory=list)

    @property
    def v7(self) -> str:                       # where the pipeline scripts are (name kept from the bench this came from)
        return self.bench

    @property
    def sheets_dir(self) -> str:
        return self.sheets or os.path.join(self.bench, "sheets-user")

    @property
    def runs_dir(self) -> str:
        return self.runs or os.path.join(self.bench, "runs")

    @property
    def logs_dir(self) -> str:
        return self.logs or os.path.join(self.data, "logs")

    @property
    def uploads_dir(self) -> str:
        return os.path.join(self.data, "uploads")

    @property
    def jobs_dir(self) -> str:
        return self.jobs or os.path.join(self.data, "jobs")

    @property
    def jobs_file(self) -> str:
        return os.path.join(self.data, "jobs.json")

    @classmethod
    def from_env(cls) -> "Settings":
        sys.path.insert(0, os.path.join(REPO, "pipeline", "lib"))
        import wfenv  # noqa: E402  loads .env into os.environ
        e = os.environ
        return cls(bench=wfenv.PIPELINE, data=os.path.join(wfenv.HOME, "studio"), runs=wfenv.RUNS, sheets=wfenv.SHEETS,
                   logs=os.path.join(wfenv.HOME, "logs"), jobs=os.path.join(wfenv.HOME, "jobs"), play_port=int(e.get("WF_PLAY_PORT", 19742)),
                   min_mem_model_mb=int(e.get("WF_MIN_FREE_MB", 0)),
                   model_label=f"{e.get('WF_PROVIDER', '?')}: {wfenv.MODEL_BUILDER or 'не настроена'}")
