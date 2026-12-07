"""PlayServer: put a built world on the play server (v7/play-world.sh, port 19742) and stop it.

Before replacing or stopping the server we ask it who is online (rule: never restart a server under players
without the user's explicit confirmation).
"""
from __future__ import annotations

import os
import re
import time

from ..domain import Invalid, Job, JobKind, JobState, OnlinePlayers, PlayServer, Refused
from .context import Ctx
from .jobs import JobsService
from .status import PLAY_UNIT, StatusService
from .worlds import WorldsService

LIST_RX = re.compile(r"There are (\d+)/\d+ players online:?(.*)", re.S)


class PlayService:
    def __init__(self, ctx: Ctx, status: StatusService, jobs: JobsService, worlds: WorldsService):
        self.ctx, self.status, self.jobs, self.worlds = ctx, status, jobs, worlds
        jobs.on_finish(JobKind.PLAY, self._finish)

    def server(self) -> PlayServer:
        return self.status.play_server()

    def online(self) -> OnlinePlayers:
        ps = self.status.play_server()
        if not ps.running or not ps.container:
            return OnlinePlayers(0, [])
        d = self.ctx.infra.docker
        since = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(self.ctx.infra.host.now() - 1)) + "Z"
        rc, _ = d.exec(ps.container, ["send-command", "list"])
        if rc != 0:
            return OnlinePlayers(0, [], known=False)
        for _ in range(6):
            self.ctx.infra.sleep(0.5)
            m = LIST_RX.search(d.logs_since(ps.container, since))
            if m:
                rest = m.group(2).strip().splitlines()
                names = [n.strip() for n in (rest[0] if rest else "").split(",") if n.strip()]
                return OnlinePlayers(int(m.group(1)), names)
        return OnlinePlayers(0, [], known=False)

    def _ensure_nobody(self, confirm: bool) -> None:
        if confirm:
            return
        on = self.online()
        if not on.known:
            raise Refused("Игровой сервер не ответил, кто онлайн. Если уверены, что никто не играет — подтвердите.",
                          code="players_unknown")
        if on.count:
            raise Refused(f"На игровом сервере сейчас играют ({on.count}: {', '.join(on.names) or 'без имён'}). "
                          "Остановить их игру всё равно?", code="players_online",
                          details={"count": on.count, "names": on.names})

    def play(self, run: str, confirm: bool = False, force: bool = False) -> Job:
        p = self.worlds.run_path(run)
        if not self.ctx.infra.files.exists(os.path.join(p, "world.tar.gz")):
            raise Invalid("В этом прогоне нет собранного мира (world.tar.gz).", details={"run": "нет мира"})
        if self.jobs.active(JobKind.PLAY):
            raise Refused("Игровой сервер уже запускается — подождите.", code="busy")
        _, avail = self.ctx.infra.host.memory_mb()
        need = self.ctx.settings.min_mem_play_mb
        if avail < need and not force:
            raise Refused(f"Мало свободной памяти: {avail / 1024:.1f} ГБ, серверу нужно ≥ {need / 1024:.1f} ГБ "
                          "(вероятно, работает локальная модель). Попробуйте позже.", code="low_memory",
                          details={"available_mb": avail, "need_mb": need})
        if self.status.play_server().running:
            self._ensure_nobody(confirm)
        s = self.ctx.settings
        stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(self.ctx.infra.host.now()))
        log = os.path.join(s.logs_dir, f"play-{stamp}.log")
        self.ctx.infra.files.write_text(log, "")
        wid = world_id_of(self.ctx, p)
        env = {"FORCE": "1"} if force else None
        try:
            self.ctx.infra.units.start(PLAY_UNIT, [os.path.join(s.v7, "play-world.sh"), p], cwd=s.v7, log_path=log, env=env)
        except RuntimeError as e:
            raise Refused(f"Не удалось запустить: {e}", code="start_failed")
        job = self.jobs.add(JobKind.PLAY, PLAY_UNIT, {"run": run, "world_id": wid}, log)
        self.status.invalidate()
        return job

    def stop(self, confirm: bool = False) -> str:
        if not self.status.play_server().container:
            return "игровой сервер и так не запущен"
        if self.status.play_server().running:
            self._ensure_nobody(confirm)
        r = self.ctx.infra.shell.run([os.path.join(self.ctx.settings.v7, "play-world.sh"), "stop"], timeout=120)
        self.status.invalidate()
        if not r.ok:
            raise Refused(f"play-world.sh stop: {r.text}", code="stop_failed")
        return r.text or "остановлен"

    def _finish(self, job: Job) -> None:
        tail = self.jobs.log_tail(job, 30)
        if "play server mc-" in tail and "is up" in tail:
            job.state, job.result = JobState.DONE, job.params.get("run")
            m = re.search(r'look for "([^"]+)"', tail)
            if m:
                job.params["lan_name"] = m.group(1)
            job.message = f"сервер запущен: в сети ищите «{m.group(1)}» (порт {self.ctx.settings.play_port})" if m \
                else "сервер запущен"
            job.message += lan_note(tail)
        else:
            job.state = JobState.FAILED
            job.message = "сервер не запустился: " + (tail.splitlines()[-1] if tail else "нет вывода")


def world_id_of(ctx: Ctx, run_path: str) -> str | None:
    """addon/<id>_bp inside world.tar.gz (what play-world.sh uses)."""
    try:
        for n in ctx.infra.files.tar_names(os.path.join(run_path, "world.tar.gz"), 200):
            m = re.match(r"^addon/([a-z0-9]+)_bp/?$", n)
            if m:
                return m.group(1)
    except Exception:
        return None
    return None


def lan_note(log: str) -> str:
    """What play-world.sh did about LAN discovery (UDP 7551: consoles see only the server holding it)."""
    notes = []
    for line in log.splitlines():
        if (m := re.match(r"stopped (\S+): it held LAN discovery", line)):
            notes.append(f"остановлен {m.group(1)}: он занимал поиск по сети (вернуть: docker start {m.group(1)})")
        elif (m := re.match(r"warning: LAN discovery is held by (\S+), the test server of the running build", line)):
            notes.append(f"поиск по сети занят тестовым сервером идущей сборки ({m.group(1)}): приставка увидит этот мир, "
                         "когда сборка закончит проверку — тогда запустите его снова")
        elif line.startswith(("WARNING: consoles will not see", "warning: LAN discovery")):
            notes.append("приставка может не увидеть мир: " + line.split(": ", 1)[1])
    return "".join(". " + n for n in dict.fromkeys(notes))

