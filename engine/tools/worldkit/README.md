# worldkit — tools for building and testing story worlds

The guide is `docs/worldbuilding/README.md`. Every tool prints its usage when run without
arguments. All tools run from any folder.

| Tool | What it does |
|---|---|
| `new-world.sh <id> "<Name>" <prefix>` | new world from the clean template: engine + a small sample in the 4 content files, new UUIDs, compose service, pack attached |
| `template/` | the template itself (engine files and the sample); `template.mjs` copies it (new-world.sh runs it) |
| `lint.mjs addon/<id>_bp` | offline pack check: syntax, imports, API names, UUIDs, dialogue, attachment, **engine untouched**, and the content (`content-check.mjs`): story links, gates, ids of blocks/items/mobs/states with suggestions, a dry run of every structure, quest blocks, no sample left; v3.3: arenas closed, parkour not walkable, door texts with barriers, riddles (answer not in the text, not a story name); prefabs: their blocks, placement, 3D walk inside them (gates, arenas, a short way out) |
| `mob.mjs <id> <mob> --model chudo\|serpent` | a world's own monster: generated model, texture, animations (resource pack `addon/<id>_rp`, mounted and required) and behaviour (monster/boss/idle); use `<prefix>:<mob>` in FIGHTS (07); models in `mobs/models.mjs`, `mobtest/` checks them on consoles |
| `switchcheck.mjs addon/<id>_bp` | M27 switch path ("black stones", engine `switchpath.js` + `switchStones` in build.js): solves every layout by a search over (walker position, raised groups) - solvable, the shortest solution, not trivial, no shortcuts, solo rhythm possible; lint runs the same check |
| `prefab/` | ready-made buildings: `lib/<name>/` (.mcstructure, card.txt with rooms and openings, plans) for structures.js `PREFABS` (03 M26); `genserver.sh`, `prefabkit_bp`, `dump2volume.mjs`, `card.mjs` cut new ones out of a generated world; `import.mjs` brings in a downloaded build (.mcstructure, .schem, .litematic, .nbt; Java blocks mapped to Bedrock) (prefab/README.md) |
| `geocheck.mjs addon/<id>_bp` | offline map check: every road/stair/tunnel step ≤ 1 block, no liquid on roads, river and swim crossings, coverage of every x |
| `lookup.mjs <what> <name>` | short answers from the reference: `api`, `api-search`, `block`, `blocks`, `item`, `entity`, `effect`, `enchant`, `cmd`, `mob`, and `recipe M<n>` (one mechanic from 03 with its code) |
| `testserver.sh start|stop|clean|status <id> [--fresh]` | copy of a world (or a fresh one) on port 19242; `start` waits until it is ready |
| `bot.sh start|log|stop` | headless test player (built from `tools/expbot` on first use) |
| `mc.sh [-c container] <command>` | run a console command and print the server's answer |
| `dbg.sh [-c container] [-p prefix] [-w sec] [-u text] <cmd>` | run a pack debug command (`scriptevent <p>:dbg ...`) and print its log; `selftest` and `reset` wait for their last line |
| `upgrade.sh <id>` | rewrites a template world's engine files from the current template (content untouched); also undoes accidental engine edits |
| `play.sh` | helpers for a playthrough script (`. tools/worldkit/play.sh mc-<id>-test <p>`; talk, answer, press, stand, walk with real walking time, arrow, winfight, expect; a second bot) |
| `fetch-reference.sh` | (re)download the reference: Script API types, vanilla blocks/items/entities/commands, mob table |
| `mobstats.mjs` | builds `reference/mobs.md` from vanilla mob files (run by fetch-reference) |

Environment: `MC` (container for mc.sh/dbg.sh when `-c` is not given; no default), `PREFIX` (default
`exp`), `TEST_PORT` (default 19242), `WORLDKIT_CACHE` (default `~/.cache/worldkit`: test copies,
bot binary, bot logs).

Requirements: Docker (with compose), node ≥ 18, jq, rsync, curl. No npm packages.
