"""service: business logic. Knows nothing of HTTP; talks to the host only through infra ports (ctx.infra)."""
from __future__ import annotations

from dataclasses import dataclass

from ..config import Settings
from .builds import BuildsService
from .catalog import Catalog
from .experiments import ExperimentsService
from .context import Ctx, Infra
from .jobs import JobsService
from .play import PlayService
from .sheets import SheetsService
from .status import StatusService
from .worlds import WorldsService


@dataclass
class Services:
    status: StatusService
    jobs: JobsService
    catalog: Catalog
    sheets: SheetsService
    builds: BuildsService
    worlds: WorldsService
    play: PlayService
    experiments: ExperimentsService

    def stop_job(self, job_id: str):
        """Stop a running job of the studio (never someone else's unit)."""
        job = self.jobs.get(job_id)
        from ..domain import JobKind, Refused
        if job.kind == JobKind.BUILD:
            return self.builds.stop(job)
        if job.kind == JobKind.SHEET:
            return self.sheets.stop(job)
        raise Refused("Запуск игрового сервера не останавливается — дождитесь его и нажмите «Остановить сервер».",
                      code="not_stoppable")


def build_services(infra: Infra, settings: Settings) -> Services:
    ctx = Ctx(infra, settings)
    jobs = JobsService(ctx)
    status = StatusService(ctx, jobs)
    catalog = Catalog(ctx)
    sheets = SheetsService(ctx, status, jobs, catalog)
    builds = BuildsService(ctx, status, jobs, sheets)
    worlds = WorldsService(ctx, catalog)
    status.worlds, status.builds = worlds, builds
    play = PlayService(ctx, status, jobs, worlds)
    return Services(status, jobs, catalog, sheets, builds, worlds, play, ExperimentsService(ctx))


__all__ = ["Services", "build_services", "Infra", "Ctx"]
