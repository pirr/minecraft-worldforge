# Experiments

An experiment is a folder here with a `plan.txt` (what to build) and a `README.md` (why: the question, what changed,
what you expect). Run it with `./wf queue <name>` (add `--bg` to run it in the background, `--dry` to only list the
builds). The results stay outside the repository (`WF_RUNS`); `./wf results --exp <name>` sums them up and
`./wf results --update docs/results.csv` adds them to the repository's results table.

## plan.txt

```
# comments start with #
WF_THINKING_BUILDER=low                 # VAR=value: environment for all builds below this line
examples/sheets/teremok.txt terem Terem trm x3          # sheet, world id, Name, prefix; x3 = build it 3 times
examples/sheets/sadko.txt   sadko Sadko sdk --staged    # --staged / --single, --review / --no-review
examples/sheets/sadko.txt   sadko Sadko sdk WF_MODEL_BUILDER=other-model   # VAR=value for this line only
```

Any setting of `.env` can be changed this way (model, thinking, `WF_BUILD_LIMIT`...). `WF_MODEL_BUILDER` changes the
builder only (the planner and the reviewer keep `WF_MODEL_PLANNER` of `.env`): set both to change the whole pipeline.
With a local server that serves one model at a time (llama.cpp), switching models also needs `WF_LLM_START`. Sheet paths are relative to
the repository root (or absolute).

## Rules that keep results comparable

- **Commit before you run.** Every run records the code version (`git describe`) in `run-info.json`; a run of
  uncommitted code is marked `-dirty` and lists the changed files.
- **Run experiments from a second copy** (`./wf worktree ../worldforge-exp <tag>`), so that editing the code in your
  main copy does not change a queue that is running. Both copies share the model (one build at a time on the
  machine, the others wait), the run folders and the installed tools.
- **Repeat.** One run says little: the same model and sheet can PASS once and stop at BUILDS the next time.
  Three runs per setting is the minimum for a claim.
- **Write down the result** in the experiment's README.md (the table of `./wf results --exp <name>` and what you
  conclude), then update STATUS.md if it changes what users should expect.
