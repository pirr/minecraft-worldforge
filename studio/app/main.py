"""Composition root: real infra → services → HTTP API, plus the web UI as static files."""
from __future__ import annotations

import os

from fastapi.staticfiles import StaticFiles

from .api import create_app
from .config import Settings
from .infra import DockerCli, LinuxHost, LocalFiles, ProcessUnits, SubprocessShell
from .service import Infra, build_services


def make_app():
    settings = Settings.from_env()
    for d in (settings.data, settings.logs_dir, settings.uploads_dir, settings.sheets_dir, settings.runs_dir):
        os.makedirs(d, exist_ok=True)
    shell = SubprocessShell()
    units = ProcessUnits(shell, os.path.join(settings.bench, "lib", "bg.sh"), os.path.join(os.environ["WF_HOME"], "jobs"))
    infra = Infra(units=units, shell=shell, files=LocalFiles([settings.bench, settings.data, settings.runs_dir, settings.sheets_dir,
                                                               settings.logs_dir, os.environ["WF_HOME"]]),
                  docker=DockerCli(shell), host=LinuxHost(shell, sys="/sys"))
    app = create_app(build_services(infra, settings))
    web = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "ui", "web")
    app.mount("/", StaticFiles(directory=web, html=True), name="web")

    @app.middleware("http")
    async def revalidate(request, call_next):
        # the page and its script are asked again each time (an unchanged file is a short 304): a browser must not keep
        # an old app.js after the studio was updated
        resp = await call_next(request)
        if not request.url.path.startswith("/api"):
            resp.headers["Cache-Control"] = "no-cache"
        return resp
    return app


