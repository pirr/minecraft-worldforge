# Working on worldforge: code, experiments, results

How to change the engine and the pipeline and measure the effect, without mixing code, worlds and results.

## What lives where

| What | Where | In git |
|---|---|---|
| engine, guide, worldkit, pipeline, prompts, studio, docs, example sheets | this repository | yes |
| experiment definitions (`plan.txt` + `README.md`) | `experiments/<name>/` | yes |
| results table (one row per run) | `docs/results.csv` | yes |
| builds: worlds, plans, agent sessions, verdicts | `WF_RUNS` (set it outside the repo, e.g. `~/worldforge-data/runs`) | no |
| your scenario sheets | `WF_SHEETS` (e.g. `~/worldforge-data/sheets`) | no |
| installed tools, workspaces, caches, job state | `.wf/` of each copy of the code | no |

Set `WF_RUNS` and `WF_SHEETS` in `.env`; `./setup.sh` keeps them when it is run again.

## Two copies of the code

- **Main copy** (where you edit): branches, commits, quick checks, single test builds (`./wf build ...`).
- **Experiments copy**: `./wf worktree ../worldforge-exp v0.2` makes a second checkout of a tag or commit. It gets
  its own `.wf/` (workspace, job state) and ports, and shares the run folders, the sheets, the installed tools and
  the model with the main copy. A queue running there is not affected by your edits. Move it to newer code with
  `git -C ../worldforge-exp checkout --detach <ref>`.

**One model job at a time on the machine.** Every build and sheet job takes a lock (`WF_LOCK`, default
`~/.cache/worldforge/model.lock`) before it starts; the others print who holds it and wait. A lock of a process that
is gone is taken over.

## The loop

1. Change the code on a branch.
2. Quick checks: `bash -n` on changed scripts, `cd studio && ../.wf/venv/bin/python -m pytest -q tests`, one build
   of a small sheet if the change touches the pipeline.
3. Commit, tag the version to measure (`git tag v0.2-rc1`). For a change aimed at one stage of the staged builder
   (a prompt, a gate, an engine helper), measure that stage first: `./wf replay <run dir> <stage> [K] --bg` runs it K
   times (4) from the state it started from in that build and prints its gate pass rate (`runs/replay/.../summary.json`);
   compare the rate before and after the change on the same run dirs. `./wf replay <run dir> --list` shows the stages.
   The release reference is `experiments/reference` (6 sheets x 3, from a frozen tag).
   A staged build that stopped at a stage: `./wf resume <run dir> [stage] --bg` builds a new run from the state before
   that stage (default: the one it stopped at) - the earlier stages are not built again (`resumed-from.json` in the run).
   A step stage that fails all its attempts no longer stops the build: the bench simplifies it (players only reach the
   step's place) and goes on; such a world's verdict is `PASS-SIMPLIFIED`, not `PASS` (`simplified.json` in the run).
4. Describe the experiment in `experiments/<name>/` (the question first) and run it in the experiments copy:
   `./wf queue <name> --bg`; follow with `./wf log queue`, stop with `./wf stop queue`.
5. `./wf results --exp <name>`: verdicts per model, thinking and builder. Write the table and the conclusion into
   the experiment's README.md; `./wf results --update docs/results.csv` adds the runs to the results table.
6. Update STATUS.md if users should expect something different; merge, push.

## What every run records

`<run>/run-info.json`: code version (`git describe`, commit, branch, uncommitted files), experiment and repeat,
sheet, world id, provider, models, thinking levels, builder type, review, context, time limit. `engine-sha.txt` is the
fingerprint of the engine snapshot taken when the run started: the workspace, every stage and `score.sh` use that snapshot,
so engine edits made in the copy during the run change neither the build nor its check. `score.json` has the
verdict and the checks (blocking lint failures and QUALITY lines - texts, riddle style, tuning - counted apart; only the
blocking ones decide the verdict), `metrics.json` the agent's numbers (turns, tokens/s, context peak). `pipeline/results.py`
reads these three files.

## Rows of docs/results.csv

`harness` is `worldforge` for runs of this repository; `v1`...`v7b` (with `code` = `bench-...`) are the research
bench this repository came from, kept for reference. `clean` = `no` marks runs that are not a fair measurement
(see STATUS.md). `total_min` is the whole build (planner, builder, checks, review), `wall_min` the builder alone.
