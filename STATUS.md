# Status

worldforge v0.1, December 2026. This page is the honest list: what works, what does not, what is being fixed and
what is planned. Numbers come from the research bench this repository was extracted from (same engine, prompts and
checks; one machine, a local model).

## Works

- **The full pipeline, end to end:** sheet → planner (with planlint and up to two fix cycles) → builder → independent
  check (lint, geometry check, a real Bedrock server, selftest, a bot playing the world to victory, reset) → verdict.
- **Local models through any OpenAI-compatible server** (Ollama, LM Studio, llama.cpp, vLLM) and **cloud models**
  (Anthropic Claude through the official SDK; OpenAI, OpenRouter and other OpenAI-compatible endpoints).
- **Results with a local model** (Qwen4-35B-A3B, IQ4_XS, 16 GB GPU), current pipeline, single builder:
  4 runs on 3 sheets → **2 PASS, 2 PLAYABLE-UNTESTED**; a passing build took 28–30 minutes. All numbers:
  [Model results](#model-results) below.
- **Cloud:** Claude Haiku passed the benchmark task in an earlier version (27.5 min); the current pipeline has not
  been measured with cloud models yet (see "In progress").
- **Sheet writer:** from 30+ built-in public-domain tales, your own short story, or a long text (book digest first).
- **World content:** terrain and buildings, NPC dialogue, 4–5 story steps from ~30 mechanics (lock and key,
  riddles from a riddle bank, levers, co-op puzzles for two players, parkour, escort, fights with bosses and
  shown moves, own monster models, a twist, rewards, side quests, finale), reset to start.
- **Safety guard:** agents only work in a copy of the engine; other containers, game ports, files outside the
  workspace, git writes and sudo are blocked; the checks use the original tools, not the agent's copy.
- **Play:** `./wf play` puts a built world on a LAN server that PC, mobile and console players can join.
- **Studio web UI:** sheets, builds with live progress, world cards with plan and reviews, play server.
- **Setup:** `./setup.sh` with presets for 8 providers, a model test, its own Node 22 and agent install; `./wf doctor`.

## Model results

Measured on one machine: RTX 5060 Ti 16 GB, llama.cpp, one model at a time, a 90-minute limit per build. Every run
is scored by the same independent check (verdicts as in the README). The task, prompts and checks changed between
harness versions, so compare models **within** a table, not across tables. Every run is one row of
[docs/results.csv](docs/results.csv) (model, quant, thinking, harness, sheet, verdict, minutes, tokens/s, selftest,
playthrough, `clean` = not affected by the leak below); the agent sessions themselves are not part of this repository.

### Current pipeline (v7: planner + builder, what worldforge ships)

| Model (quant) | Builder | Runs | PASS | PLAYABLE-UNTESTED | BUILDS | BROKEN | Time of a PASS |
|---|---|---|---|---|---|---|---|
| Qwen4-35B-A3B (IQ4_XS), thinking low | single | 4 (3 sheets) | **2** | 2 | – | – | 28–30 min |
| Qwen4-35B-A3B (IQ4_XS), thinking low | staged | 10 (3 sheets) | 1 | – | 8 | 1 | 99 min |

The two PLAYABLE-UNTESTED runs hit the 90-minute limit with a world that loads and passes selftest, but whose
playthrough script the bot could not finish. The ~100–130 tokens/s of this setup matter: on a slower GPU expect
more runs to reach the time limit (raise `WF_BUILD_LIMIT`).

### One fixed world, «Teremok» (earlier harness versions v1–v6, builder only, no planner)

Clean runs only (see the note below the table).

| Model | Settings | Runs | PASS | PLAYABLE-UNTESTED | BUILDS | BROKEN | TEMPLATE ONLY | Time of a PASS |
|---|---|---|---|---|---|---|---|---|
| Claude Haiku 5.5 (cloud) ¹ | – | 1 | **1** | – | – | – | – | 27.5 min |
| Qwen4-35B-A3B (IQ3_S / IQ4_XS) | thinking low/high, v3–v6 | 10 | **9** | 1 | – | – | – | 11–94 min |
| Bonsai 2.5 27B | thinking off | 7 | **5** | – | 1 | – | 1 | 17–65 min |
| Bonsai 2.5 27B | thinking low / medium | 2 | – | – | 1 | – | 1 | – |
| Qwen3.6-35B-A3B | thinking off | 5 | 1 | 3 | 1 | – | – | 47 min |
| Qwen3.6-35B-A3B | thinking on | 3 | – | 1 | 1 | – | 1 ² | – |
| Inkling-2-Mini (IQ3_S) | thinking low | 3 | – | – | 3 | – | – | – |
| Nariq 27B | – | 2 | – | 1 | 1 | – | – | – |
| Qwen3.5-9B | – | 1 | – | – | 1 | – | – | – |
| Qwen3-27B | – | 1 | – | – | – | – | 1 | – |
| Bonsai 2 27B | – | 1 | – | – | – | – | 1 | – |
| Gemma-4-26B | – | 1 | – | – | – | 1 | – | – |

¹ Run as a Claude Code subagent, not through the pi agent: a different harness, so not directly comparable.
² The run stopped after 4 minutes on one malformed tool call.

**Not counted above (not clean):** 14 runs from 2–5 December could read the previous run's full design report,
left in the workspace by a bug (fixed since; the workspace is now a fresh copy for every build). Among them are 9 Qwen4
runs (6 PASS) and an Inkling-2-Mini PASS. They show the model *can* finish the world,
not how often it does from scratch.

**What this means for choosing a model:** a 27–35B model with reliable tool calling works, with the right thinking
setting (off for Bonsai 2.5; low or high for Qwen4); smaller or weaker tool-callers end with the template or a world that
does not load. Thinking effort matters as much as the model: the same Bonsai 2.5 passed 5 of 7 with thinking off and
0 of 2 with thinking on. No cloud model has been measured with the current pipeline yet — results are welcome.

## Does not work / known limits

- **Worlds are in Russian only.** The guide, prompts and planlint are written for Russian; a plan in another
  language fails planlint. Sheets must be Russian too. (English worlds: planned.)
- **The studio UI is in Russian.**
- **Only Linux is tested.** macOS and Windows/WSL2 with Docker Desktop may work but were never run; the play server
  uses host networking for LAN discovery, which Docker Desktop does not fully support.
- **Not every build passes.** With a local model expect some BUILDS/PLAYABLE-UNTESTED results; read the run's
  `review-auto.txt` and agent session to see why. Rebuilding the same sheet often gives a different result.
- **Small models do not work.** Earlier local tests with 9B–27B models mostly ended at TEMPLATE ONLY or BUILDS.
  The builder needs reliable tool calling and a long context: 64K is the floor, 128K+ is what was tested.
- **Slow.** A build is a 20–90 minute agent session (the default limit is 90 minutes), plus 5–15 minutes of checks.
- **One build at a time** per installation (one test server port, one workspace).
- **The staged builder (`--staged`) is experimental:** 1 PASS in 10 runs so far (8 BUILDS, 1 BROKEN).
- **PLAYABLE-UNTESTED is not proven playable**: the bot could not finish the agent's own playthrough script —
  sometimes the script is wrong, sometimes the world.
- **The play server is LAN-only** (`ONLINE_MODE=false`); do not expose it to the internet.
- **No login in the studio**; keep it on 127.0.0.1 unless the network is trusted.
- **Bedrock updates** can break the Script API used by the engine; the server image is pinned to `latest`.

## In progress

- **Review loop (`--review`):** a reviewer model scores the plan and the finished world (story, mechanics,
  creativity) and the builder gets one fix cycle. Being measured now: it improves stories, but a fix can also break
  a passing world (a re-check runs after every fix).
- **Staged builder fixes:** better hand-over between stage agents, so stages stop undoing each other's work.
- **Cloud model measurements** of the current pipeline (Claude, OpenAI) to publish pass rates, time and cost.
- **Mechanics M28–M30** (newest): in the guide and the engine, few test builds so far.

## Planned

- English worlds (guide, prompts, planlint and riddle bank in English) and an English studio UI.
- macOS / Windows (WSL2) testing and instructions.
- A results table per model, from user-submitted runs.
- Several builds in parallel (a test port and workspace per job).
- Continue an unfinished build instead of starting from scratch.

## Reporting a problem

Open an issue with: the model and provider, `score.json`, `review-auto.txt` and, if you can, the last part of
`stdout.txt` from the run folder. Run folders can be large: do not attach `world.tar.gz` or whole sessions unless
asked.
