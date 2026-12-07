# worldforge studio

A small web UI over the pipeline: write scenario sheets (from a tale, your story or a book), start and watch builds
(live log, stages), browse built worlds with their plans and reviews, and put a world on the play server.

```bash
./wf studio          # from the repo root; http://127.0.0.1:8790
```

It runs the same scripts as `./wf` (`pipeline/build-world.sh`, `sheet-job.sh`, `play-world.sh`) as background jobs
(`pipeline/lib/bg.sh`), so a build started in the UI shows up in `./wf jobs` and the other way round. One build or
sheet at a time. There is no login: keep `WF_STUDIO_HOST=127.0.0.1` unless your network is trusted.

The UI text is in Russian for now (an English UI is planned, see STATUS.md).

- `app/` - FastAPI: `api/` (HTTP + SSE), `service/` (jobs, builds, sheets, worlds, play, status), `infra/` (shell,
  docker, background jobs, host readings), `domain.py`
- `ui/` - static HTML/JS, no build step
- tests: `../.wf/venv/bin/pip install -r requirements-test.txt` (or `uv pip`), then `../.wf/venv/bin/python -m pytest -q tests`
