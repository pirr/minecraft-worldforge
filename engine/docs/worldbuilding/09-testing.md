# 09 — Testing: offline checks, test server, bot, playthrough, live server

**Read this when:** you changed anything. Do the steps in order, and stop at the first failure.
All tools are in `tools/worldkit/` (overview: `tools/worldkit/README.md`).

## Level 1 — offline, seconds (after every edit)

```bash
node tools/worldkit/lint.mjs addon/<id>_bp        # engine untouched, content links, ids, structures dry run
node tools/worldkit/geocheck.mjs addon/<id>_bp    # every road, stair, tunnel, river crossing: no step over 1 block
```
`node tools/worldkit/autofix.mjs addon/<id>_bp` repairs what lint already knows the numbers for: an NPC or a camp
spawn inside a block or in the air (moved to the nearest spot it can stand on, recorded in scripts/fixes.js - do not edit
that file), a walk/stand/tpto/arrow target of the playthrough a few blocks off the spot players reach, and a gate on the
way along a land that players walk around (a wall across the land at its x, kept only when lint gets better), a button or
frame hanging on air (turned onto the ground under it, or a stone where it hangs, kept only when lint gets better), stepping
stones (M11) over dry ground (a pond 2 deep under them, its top 1 below the stones). verify.sh runs it
first and prints a FIXED line for each change.
Both must end with `0 failure(s)` / `no problems`. Lines marked `QUALITY` (texts, riddle style, the playing
time, tuning of fights and stones) do not count as failures: fix them when you can, they lower the world's score but
do not stop it. lint checks, among other things: every
NPC, camp, fight, reward, barrier and gate a step names exists; every gate opens; no step points
into a land that is still locked; every block, item, mob, enchantment id and block state is real
(with a suggestion when it is not); every structure places its blocks inside its loaded slice;
every fixture group has a handler; no sample text from the template is left. geocheck also fails
when a stretch of x is crossed by no checked walk ("coverage"): add a road or a `WALK_CHECKS`
entry (`swim: true` across water).

Not sure about an API, block, item or command? Look it up; don't guess:
```bash
node tools/worldkit/lookup.mjs api Entity.teleport
node tools/worldkit/lookup.mjs api-search waypoint
node tools/worldkit/lookup.mjs block oak_stairs
node tools/worldkit/lookup.mjs cmd tickingarea
node tools/worldkit/lookup.mjs mob zombie
```

## Level 2 — test server (minutes)

```bash
tools/worldkit/testserver.sh start <id> --fresh    # a fresh copy of your world on port 19242
tools/worldkit/bot.sh start                        # headless player "TestBot" joins
export MC=mc-<id>-test PREFIX=<p>                  # so mc.sh/dbg.sh talk to the test server
                                                   # (in every new shell; without MC or -c they refuse)
tools/worldkit/mc.sh effect TestBot resistance 99999 255 true
tools/worldkit/dbg.sh selftest                     # must end "selftest: N passed, 0 failed"
```
- **Everything runs in the foreground.** `testserver.sh start` waits by itself until the world is
  built and the join port is open (a few minutes; up to 15): give the command a 15-minute timeout.
  The same for `dbg.sh selftest`, `reset` and your playthrough script (5–10 minutes). Never run
  them in the background and never poll them with sleep loops or monitors: that costs many turns
  and the results come back late. Don't report while something still runs.
- **Two players:** co-op steps need a second bot: `tools/worldkit/bot.sh start 19242 Bot2` (and
  `mc.sh effect Bot2 resistance 99999 255 true`). Test the co-op way with two bots and the solo
  way with one (`bot.sh stop Bot2`).
- After editing scripts: `tools/worldkit/mc.sh reload` (the world keeps running). After **adding
  a file** or changing map.js/structures.js: start again with `--fresh` (the map is built once).
- Debug commands (`dbg.sh <command>`):
  - `step` (where the story is), `state` (everything saved), `selftest` (every barrier, marker,
    fixture, camp spot, NPC spot, boss, item and fixture handler; about a minute);
  - `tp <site>` / `tp <x> <y> <z>`: teleport all players; `goto <chapter> <step>`: jump;
  - `press <fixture id>`: like a player pressing it (real block, real handler; a lever is flipped
    first, like a pull; the bot must be near it); `answer <npc> <n>`: press button n (0 = first)
    of the NPC's talk step;
  - `fight <id>`, `win` (kill the current monsters), `mobs` (monsters and their distance);
  - `flag <id>` (set a flag: only to jump ahead, never as a test), `gear`, `journal`;
  - `-w 10 col <x> <z>`: every block of a column plus the map height there; `-w 120 map <x0> <x1>`;
  - `reset`: the whole reset, as from the journal.
- Talk to an NPC as the bot: `mc.sh execute as TestBot run scriptevent <p>:npc <npc id>` (the
  bot presses the first button). What the bot saw: `tools/worldkit/bot.sh log`.
- Block checks: `mc.sh testforblock <x> <y> <z> <block>`. "Cannot test for block outside of the
  world" means that chunk is not ticking: teleport the bot near first.

What to check after a change:
| Change | Check |
|---|---|
| structure, gate, arch, stairs | `col` at the spot and one block on each side: floor, 2+ air above (5 under arches) |
| barrier / openFlag | far away: `testforblock` fails (not ticking); `tp` the bot near: it opens within 2 s |
| fight | `mobs` every 3 s: all within 14 blocks after ~10 s; walk away 35 s and back: same wave |
| step / mechanic | "proof of play" below; `step` before and after; bot log shows the new goal text |
| gear | `give TestBot iron_sword 1 200`, then `gear` after 6 s shows damage 0 |

## Proof of play: what "tested" means

A mechanic is tested only when **both** are true:
1. **Its blocks are in the world:** `selftest` shows 0 failed (every fixture found), or
   `mc.sh testforblock <x> <y> <z> <block>` succeeds for each one.
2. **Its real trigger ran** and the step advanced:

| Mechanic | Real trigger from the console |
|---|---|
| zone, "reach", plates checked by position (a tick looks where players stand, M2) | `play.sh` `stand <x> <y> <z>`, or `mc.sh tp TestBot` to the block centre: x + 0.5 and z + 0.5 (**for z = -30 that is -29.5**, not -30.5) |
| button, lever (`press` flips it), **plate handled by its event** | bring the bot near it, then `dbg.sh press <fixture id>`. The bot has no physics: standing on a plate does **not** press it |
| anything with a time window, countdown or race | `play.sh walk` between the places (it waits the real walking time). A teleport hides a window that is too short for one player |
| target block | `play.sh` `arrow <x> <y> <z>` (kills old arrows, drops one from 28 blocks up at the block centre) |
| NPC talk | `play.sh talk <npc id>` (first button): the bot must stand within 5 blocks of the NPC, as a player would - a talk from afar is a FAIL (players can't reach an NPC inside a closed house) |
| talk step with choices | the same (first button), then `dbg.sh answer <npc> <n>` for the other buttons: test one wrong and the right one |
| fight | `dbg.sh fight <id>` or walk in, `dbg.sh mobs`, `dbg.sh win` (07) |

**Not a test:** `dbg.sh flag <id>` or `dbg.sh goto` (they skip the mechanic), teleporting the
bot to the far side of an obstacle (a river, a cliff, a wall), and teleporting between the places
of a timed mechanic. The bot cannot walk; whether
players can walk, swim or climb across is proven by geocheck (with coverage and `swim: true`)
plus `dbg.sh -w 10 col <x> <z>` at both ends of every crossing. If you could not prove a
mechanic, say so in your report: "not tested" is useful, "tested" when it wasn't is harmful.

## Level 3 — full playthrough

Write `tools/<id>-playthrough.sh` with the helpers of `tools/worldkit/play.sh` (see its
header): from the first step to the victory, real triggers only, `expect` after every step.
```bash
#!/usr/bin/env bash
. tools/worldkit/play.sh mc-<id>-test <p>
expect 0.0
talk keeper;                               expect 0.1
site pier; press lamp0; press lamp1; press lamp2;   expect 0.2
winfight;                                  expect 1.0
site camp1;                                expect 1.1
# a timed step: walk, don't teleport
walk 300 -52 -20; press bellA; walk 300 -52 20; press bellB;   expect 1.2
# a co-op step with two bots (Bot2 started before)
stand 210 -53 30; stand 236 -53 30 Bot2;    expect 1.3
# ... every step of every chapter ...
winfight;                                  expect done
summary
```
Write two such scripts when the world has co-op steps: one with two bots, and one with TestBot
alone (proves every solo way).
Run it: `bash tools/<id>-playthrough.sh`. Every line must say PASS, `summary` must show
`0 failed` and no script errors. Then `dbg.sh reset` and `dbg.sh selftest` once more (0 failed).

## Level 4 — the live server

1. Only after levels 1–3 pass.
2. `tools/worldkit/mc.sh -c mc-<id> reload` loads the changed scripts. **Nobody is kicked**, and
   new `REPAIRS` run now (06). **Exception: a new script file.** `reload` only knows the files that
   existed at server start, and fails with `Import [x.js] not found`, which stops the whole
   pack. After adding a file, run `docker restart mc-<id>` when nobody is playing, and check the
   log for `ready`. A restart is also needed for changes to `docker-compose.yml` or
   `server.properties`.
3. Watch the log for a minute: `docker logs --since 2m mc-<id> 2>&1 | grep '<Name>\]'`.
4. If players are online, tell them what changed (`tellraw`).

## Clean up

```bash
tools/worldkit/bot.sh stop
tools/worldkit/testserver.sh clean <id>      # removes the container and the copy
```
Don't use `pkill -f <pattern>`: it also kills your own shell when the pattern is in its command
line. `bot.sh stop` uses a PID file.
