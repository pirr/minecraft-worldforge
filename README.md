# worldforge

**AI agents build playable story worlds for Minecraft Bedrock — with a local model on your own GPU, or with a cloud model.**

You give it a *scenario sheet* (a one-page outline: a fairy tale, your own story or a book chapter turned into
places, characters and 4–5 game steps). A **planner** agent turns it into a concrete plan, a **builder** agent
writes the world as a Bedrock add-on (terrain, buildings, NPCs, quests, riddles, fights, co-op puzzles), and an
**independent check** starts a real Bedrock server and has a bot play the world from start to victory. You get a
verdict, the full agent transcripts and a world you can put on a server and play — on PC, phones and consoles on
your home network.

> **Status: early, experimental (v0.1).** It works end-to-end, but not every build succeeds, and some parts are
> still rough. Read **[STATUS.md](STATUS.md)** before you invest time: it lists what works, what does not, and what
> is being fixed.

```
 sheet ──► planner agent ──► PLAN.json ──► builder agent ──► Bedrock add-on ──► check: lint, test server,
 (story)     (planlint)       (contract)    (lint, verify)    (behavior pack)    bot plays it ──► verdict
```

## What you need

| | Minimum | Notes |
|---|---|---|
| OS | Linux (x86-64 or arm64) | macOS / Windows (WSL2) should work with Docker Desktop, but are untested |
| Docker | Docker Engine + compose plugin | runs the Bedrock test servers (`itzg/minecraft-bedrock-server`) |
| Tools | bash, git, curl, jq, rsync, tar, Python 3.10+ | Node.js is installed by setup if yours is older than 22 |
| RAM | 8 GB + your model | each test server takes ~1.5 GB |
| A model | see below | needs tool calling and a long context (64K+, 128K+ recommended) |

### Choosing a model

The builder is a coding agent that works for 30–120 minutes and reads/writes many files, so the model matters more
than anything else.

- **Local (free, private, slow):** any OpenAI-compatible server — Ollama, LM Studio, llama.cpp `llama-server`,
  vLLM. What was tested: a Qwen 35B-A3B class model (IQ4_XS) on a 16 GB GPU with a 256K context: 2 of 4 single-builder
  runs reached PASS (28–30 min each), the other 2 were playable but not proven. Per-model numbers, local and cloud: [STATUS.md → Model results](STATUS.md#model-results).
- **Cloud (fast, paid):** Anthropic (Claude), OpenAI, OpenRouter or any OpenAI-compatible endpoint. Strong models
  pass more often and in less time, but a build is a long agent session: watch your token spending on the first runs.

You can use different models for the builder and the planner/reviewer.

## Quick start

```bash
git clone https://github.com/pirr/minecraft-worldforge.git && cd minecraft-worldforge
./setup.sh            # checks tools, asks where your model runs, installs the agent, tests the model
./wf build examples/sheets/teremok.txt terem Terem trm     # a small example world, 30-120 min
```

`setup.sh` asks a few questions (provider, URL, API key if needed, model id, context size) and writes `.env`.
Non-interactive:

```bash
./setup.sh --provider ollama --model qwen3:32b --yes
./setup.sh --provider anthropic --api-key "$ANTHROPIC_API_KEY" --model claude-opus-5-5 --yes
./setup.sh --provider openrouter --api-key sk-or-... --model <model id> --yes
./setup.sh --provider custom --base-url http://192.168.1.10:8080/v1 --model my-model --yes
```

Check everything at any time with `./wf doctor`.

## Making your own world

```bash
./wf tales                                   # built-in public-domain tales
./wf sheet tale 4 morozko                    # the model writes sheets/morozko.txt from tale #4
./wf sheet story my-story.txt dragon         # ... from your own short story (up to ~8000 characters)
./wf sheet book book.txt hobbit "" "chapter 5"   # ... from a long text: digest first, then the sheet
#   now read and edit sheets/<name>.txt - it is plain text

./wf build sheets/morozko.txt morozko Morozko mrz      # id, Name (latin), 2-4 letter prefix
./wf build sheets/morozko.txt morozko Morozko mrz --bg # in the background; ./wf log, ./wf jobs, ./wf stop
./wf worlds                                  # your builds and their verdicts
./wf play runs/1207-0813-world-morozko       # play it: Minecraft -> Play -> Friends -> LAN Games -> "MorozkoTest"
./wf play stop
```

Or do all of this in the web UI: `./wf studio` → http://127.0.0.1:8790 (UI text is in Russian for now).

Options of `./wf build`: `--review` (a reviewer checks the plan and the finished world, one fix cycle each),
`--staged` (one agent per stage instead of a single builder — experimental), `--play` (put the world on the play
server when it passes).

### Verdicts

| Verdict | Meaning |
|---|---|
| **PASS** | lint clean, the server builds the world, selftest passes, the bot plays the agent's own playthrough to victory |
| PLAYABLE-UNTESTED | everything except a passing bot playthrough: usually playable, not proven |
| BUILDS | the server loads it, but lint or selftest still fail |
| BROKEN | the add-on exists but the server cannot load its scripts |
| NOTHING / TEMPLATE ONLY / PLAN-FAIL | no real world (the agent did not get far, or the plan never passed planlint) |

Every build lives in `runs/<date>-world-<id>/`: `score.json`, `world.tar.gz`, `plan.json`, `review-auto.txt` and the
complete agent sessions (`session/*.jsonl`) — useful to see *why* something failed.

## How it works

| Part | Folder | What it is |
|---|---|---|
| Engine + guide | `engine/` | a Bedrock add-on template (a script engine: terrain, buildings, NPCs, story steps, fights, ~30 mechanics), the world-building guide the agents read (`docs/worldbuilding`) and `tools/worldkit`: lint, geometry check, test server, headless test bot, playthrough scripting, debug commands |
| Pipeline | `pipeline/` | `build-world.sh` (planner → builder → check → review), the agents' prompts (`prompts/`), plan schema and planlint (`planner/`), sheet writer (`sheets/`), the safety guard and the verify gate (pi extensions), scoring |
| Studio | `studio/` | web UI + HTTP API over the same scripts |
| Agent | installed by setup | [pi](https://github.com/earendil-works/pi) coding agent 1.7.0, with its own Node; config generated from `.env` |

Agents work in a **copy** of `engine/` (`.wf/work/slot`) and cannot read or change anything else: `pipeline/guard.ts`
blocks commands outside the workspace, other containers, game ports, git writes, sudo and so on. The check after
the build puts the original tools back, so an agent cannot pass by editing the checks.

Settings are in `.env` (see [.env.example](.env.example)); everything worldforge installs or writes is under `.wf/`,
`runs/` and `sheets/` inside the repo. To uninstall, delete the folder (and the `itzg/minecraft-bedrock-server`,
`golang` and `alpine` images if you like).

## Playing on consoles

The play server is visible on your home network as a LAN game. Consoles, phones and PCs on the same network find it
under **Play → Friends → LAN Games**. Each player needs their own Microsoft account. The servers run with
`ONLINE_MODE=false` for LAN play: do not expose them to the internet.

## Contributing

How to change the engine or the pipeline and measure the effect (experiments, a second copy of the code, the
results table): [docs/workflow.md](docs/workflow.md).

Issues and pull requests are welcome — especially build transcripts of models not listed in STATUS.md, and fixes
for the items in its "known problems". Please run `cd studio && ../.wf/venv/bin/python -m pytest -q tests` before
sending UI/API changes.

Minecraft is a trademark of Mojang/Microsoft; this project is not affiliated with them. Running a Bedrock Dedicated
Server means accepting the [Minecraft EULA](https://www.minecraft.net/eula) (the container is started with
`EULA=TRUE`). `fetch-reference.sh` downloads Mojang's public `bedrock-samples` data and the `@minecraft/server`
type definitions at setup; they are not part of this repository.

## License

[MIT](LICENSE)
