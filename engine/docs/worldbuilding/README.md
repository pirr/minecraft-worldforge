# Building a story world — start here

**Audience:** an AI model of any size asked to create a story world for this Minecraft Bedrock
server. **This page is enough to build a world.** Files 01–10 are a reference: don't read them
whole. Open only a section this page names, with the command it gives (section 9). Never read the
engine files. Reading less leaves room for your own work.

## 1. What you build

- One Bedrock Dedicated Server world in Docker plus one behavior pack (JavaScript Script API).
  Players: 1–3 people on consoles (two on one PS5 split screen + one on a Switch), often children,
  LAN only, **Adventure mode** (they can't break or place blocks). Player text is Russian with `§`
  colour codes; code, comments and logs are English.
- `tools/worldkit/new-world.sh <id> "<Name>" <prefix>` makes `addon/<id>_bp/` from a clean
  template: a finished **engine** (map building, story state, NPC talks, side quests, fights,
  gates, camps and respawns, gear upkeep, locator marks, sidebar, journal, victory, reset, debug
  commands, selftest) and a small working **sample** in four content files. Replace the sample:

| Content file (yours) | What goes in it |
|---|---|
| `scripts/map.js` | lands (style, heights), sites, roads, stairs, rivers |
| `scripts/structures.js` | buildings, quest blocks (`FIXTURES`), collectibles (`MARKERS`), blocks that change (`BARRIERS`) |
| `scripts/story.js` | texts, NPCs, camps, chapters and steps, side quests, fights, rewards, dialogue |
| `scripts/mechanics.js` | your mechanics: handlers and tick functions that end with `setFlag(id)` |

The 12 engine files are never edited: `lint.mjs` compares them with the template.

## 2. Order of work

1. **Design (section 3, 4).** Fill in the scenario sheet. Score every main step (section 3.7).
2. **Create:** `tools/worldkit/new-world.sh <id> "<Name>" <prefix>`, then read the four sample
   files once (`cat addon/<id>_bp/scripts/{map,structures,story,mechanics}.js`, ~350 lines): they
   show every format below working.
3. **Write** `map.js` → `node tools/worldkit/geocheck.mjs addon/<id>_bp` (no problems), then
   `structures.js`, `story.js`, `mechanics.js` → `node tools/worldkit/lint.mjs addon/<id>_bp`
   after each file. lint must end with `0 failure(s)`. It checks the engine, every id, story link,
   gate, twist, the estimated playing time and that no sample text is left.
4. **Test (section 7)** — all of it, in the foreground, before you report.
5. **Report:** the scenario sheet with scores, the files, the commands you ran and what they
   showed, what could not be tested. Don't switch the live server (`./world.sh`) unless asked.

## 3. Design rules (details: 02-story-design.md)

1. **Source.** A free story (folk tale, myth, old novel, history) or only the *shape* of a modern
   one. List its 5–8 most memorable moments and ask for each: what do the players DO here? **The
   most famous moment** (the song, the riddle, the trick) becomes an action, best in the finale.
2. **Shape.** 4–6 regions in a row, one land each, ~10 minutes each. Per region: a camp with an
   NPC who sets the goal, **3–4 main steps with mechanics, one fight, 1–2 side quests**, a payoff
   (reward + a visible change + the gate opens). Total **40–70 minutes**: lint estimates it (a
   mechanic step ≈ 1.5 min, a boss ≈ 2.5, a wave ≈ 1, a side quest 1.5–2, plus walking) and fails
   under 40. Longer walks are not content.
3. **Variety.** Mechanic families: FIGHT, PUZZLE, EXPLORE, MOVE, COOP, STORY. Neighbouring
   regions have different main families; use at least 5 families; teach, then test, then twist
   (the same mechanic comes back harder).
4. **Co-op.** At least 2 steps that **need two players by their mechanic** (two plates at once,
   one player per room, one carries while the other fights) — and each has a **solo way written in
   the code** (`everyone().length === 1` → one plate is enough, a longer window...). Nobody waits
   more than 30 s. **Timed steps:** a window must be ≥ 1.5 × the walking time between the places
   for one player (4.3 blocks/s: 60 blocks → ≥ 21 s), or a solo branch.
5. **A twist in every region** (`twist` in each chapter, lint requires it): something changes in
   the middle and the plan must change — the bridge breaks and the way goes through a cave, the
   helper turns out a thief, the river floods the road, a door locks behind the party. A twist is
   made real by a step, a barrier, a fight or a mechanic. **Not a twist:** the region's own fight
   or boss phase given a new name ("the crumbs come alive" = the planned fight).
6. **Children.** Short texts (≤ 4 short paragraphs per NPC screen), clear goals, nothing gory.
   Monsters: zombie, husk, drowned, skeleton, stray, spider, witch, slime (a named husk can be a
   "wolf"); not vindicator, ravager, evoker, warden, wither. Better armour in the rewards every
   chapter or two (the kit is leather).
7. **Score every main step**, 0–2 per question: Verb (players do something active), Clarity (≤ 8
   words, the mark leads there), Novelty, Co-op (every player has something to do), Feedback
   (sound + counter + particles), Reason, Fair failure, Length (2–5 min), Payoff, Fallback (works
   with 1 and with 3). **14/20 or more.** Calibration: "talk to" / "walk to" = Verb 0 (a transition,
   not a step); collectibles lying on the road = walking; an answer printed or standing next to the
   puzzle = Verb 1, Novelty 0; trying every button until one works = guessing, Verb 1; co-op 2 only
   when the mechanic needs two; a timed step with no solo way = Fallback 0.
8. **Side quests:** 1–2 per region, of different kinds (a fight, a mechanic of their own, a
   collection hidden off the road), each with a reward everybody gets.
9. **A mechanic once, then changed.** Every flag step names its mechanic (`mechanic: "M8"` or
   `"custom: ..."`). The same mechanic in the next region needs a new twist in the mechanic itself
   (targets that move, plates under water); lint warns otherwise.
10. **Things must be what they say.** A gate stands in a passage (the gap of a ring wall, between
   walls, in a gorge, on a bridge), never in an open field: lint walks around every gate and fails
   if it can. An arena is a closed ring (walls 2+ high or a fence) with the barrier in its only
   gap: lint walks out of every arena and fails if it can. A parkour needs real gaps over water or
   a pit, and counts only standing on the stones: lint fails stones over dry ground you walk on
   from, and warns if the text calls them "the only way" but the land goes round. A "dark cave"
   has walls and a roof. A text that opens or closes a door, gate or cage needs a real barrier
   (lint warns). Keep the land's hills: fix steep roads with STAIRS or a gentler route, never by
   flattening the land.
11. **Riddles are riddles.** The answer is not in any text of the chapter and is not a name from
   the story ("Кто от бабушки ушёл?" → Колобок is no riddle): lint fails both. A choice without a
   wrong button is a decision and needs consequences (`flag`). Don't reuse an answer or copy the
   template's. Rules and examples: 02 §6 "Riddles".
12. **A ready-made building is a place, the story is yours** (03 M26): read its card, bar only the
   card's openings, and open a short way out where its part of the story ends - never make the
   players walk back through the house (lint checks all three in 3D).

Scenario sheet (fill in before coding; a filled example:
`sed -n '/^## 9/,$p' docs/worldbuilding/02-story-design.md`):
```
WORLD / SOURCE / PITCH (2 sentences) / FINALE (which mechanics it combines)
REGION n: <name> (~min)  MAIN FAMILY: <family>  NEW MECHANIC: <M#>
  Steps: 1. <short goal> — mechanic M# — co-op: <how 2–3 share it> — solo: <the code's solo way>
  Twist: <what changes and which step/mechanic does it>
  Side quests: <1–2, other families>     Payoff: <reward + world change + gate>
  Scores: <x/20 per main step>
CHECK: neighbours differ, ≥ 5 families, ≥ 2 steps need two players (solo way in code),
  a twist per region, 1–2 side quests per region, 40–70 minutes.
```

## 4. Mechanics (the code: `node tools/worldkit/lookup.mjs recipe M8`)

| # | Mechanic | Family | Cost | | # | Mechanic | Family | Cost |
|---|---|---|---|---|---|---|---|---|
| M1 | lock and key | EXPLORE | ★ | | M14 | light carrier in the dark | COOP | ★★ |
| M2 | two plates/levers at once | COOP | ★★ | | M15 | guide and walker (safe tiles) | COOP | ★★ |
| M3 | hold the zone | FIGHT | ★★ | | M16 | split paths (A opens B's door) | COOP | ★★ |
| M4 | waves with a goal, boss with phases | FIGHT | ★★ | | M17 | sound sequence (repeat a melody) | PUZZLE | ★★ |
| M5 | lever pattern (clue elsewhere) | PUZZLE | ★ | | M18 | choice with a consequence | STORY | ★ |
| M6 | riddle (talk choices) | PUZZLE | ★ | | M19 | the world transforms | STORY | ★ |
| M7 | collectibles with a payoff | EXPLORE | ★ | | M20 | pet companion | STORY | ★★ |
| M8 | archery targets | FIGHT | ★ | | M21 | boat ride | MOVE | ★ |
| M9 | role tools: break/place listed blocks | COOP | ★★ | | M22 | shop with tokens | STORY | ★★ |
| M10 | race against rising water | MOVE | ★★ | | M23 | resource meter (cold...) | MOVE | ★★ |
| M11 | parkour with checkpoints | MOVE | ★ | | M24 | night-only events | EXPLORE | ★ |
| M12 | sneak past the sleeping guardian | MOVE | ★★ | | M25 | mini-contest | STORY | ★★ |
| M13 | carry the relic | COOP | ★★ | | M27 | switch path: a guide raises the stones (engine) | COOP | ★ |

Prefer ★ and ★★. Avoid: NPCs walking routes, redstone, deep dialogue trees, stealth that depends on
mob AI, precise jumps, crafting, waits over 2 minutes, physics puzzles (sand, water flow).

The pattern every mechanic uses (blocks in structures.js, logic in mechanics.js):
```js
// structures.js
export const FIXTURES = [fixture("bell0", "bells", 90, 22, "minecraft:stone_button", { facing_direction: 1 }, 1)];
// mechanics.js
import { setFlag, hasFlag, setFlagProgress, step, mem } from "./campaign.js";
import { FIXTURES } from "./structures.js";
import { everyone, sound } from "./util.js";
export const HANDLERS = {};      // HANDLERS[group](block, player, fixture): button, plate, target, lever
export const TICKS = [];         // functions run once per second (zones, plates by position, timers)
HANDLERS.bells = (block, player, f) => {
  if (hasFlag("bells") || step()?.flag !== "bells") return;   // only while its step is active
  const rung = mem().rung || (mem().rung = new Set());          // mem(): progress, empties on reset
  rung.add(f.id);
  setFlagProgress("bells", `${rung.size}/3`);                   // the counter on the HUD
  sound(player, "note.bell");
  if (rung.size === 3) setFlag("bells");                        // the step { type: "flag", flag: "bells" } is done
};
```
Never write the action bar; counters go through `setFlagProgress`. Tag entities you spawn with
`` `${PFX}_tmp` `` (a reset removes them). `export function init() {}` runs once (subscribe to
other events there). More helpers: 03-mechanics.md "The hooks".

## 5. The four files (details: 04-terrain.md, 05-story-data.md, 06, 07)

**map.js** (pure data; heights relative to the flat grass, y = -61):
`LANDS = [{ id, name, x0, x1, style, gate? }]` along +x, x1 − x0 ≥ 48, ridges of 8 between lands;
style: `meadow forest birch swamp taiga snow desert badlands ash cherry` (override `hills: [base,
amp, scale]`, `water`, `top`, `path`, `trees`, `plants`). `SITES = { id: { x, z, r, base? } }`
(flat circles; a camp needs r ≥ 10; keep |z| + r ≤ 50). `ROUTES = [[[x, z], ...]]` (a main road per
land near z = 0, spurs ending at site edges). `STAIRS = [{ x, z0, z1 }]`. `RIVERS = [{ points,
half: 3, level: 1, depth: 3 }]` (banks slope by themselves; a road over a river becomes a bridge).
`WALK_CHECKS = [{ name, points, swim: true }]`. **North = −z, south = +z, players go east (+x).**

**structures.js** (pure data + helpers from `./build.js`; positions from `./geo.js`: `SITES`,
`siteY(id)` = ground at a site, `ground(x, z)`):
`STRUCTURES = [[x, fn]]` — fn may place blocks only within 24 of its x (lint checks).
Helpers: `box, at, disk, ring(cx,y,cz,r,h,block,gap), ringGap, arena(cx,cz,r,{gap}) (a whole fight arena), crossWall(x,z0,z1,block) +
crossGate(x,z0,z1,gate,opts) (a gate players cannot walk around), clearAbove, post, log_, P(id,
states), camp(siteId, look), cottage(cx,y,cz,door,roof,wall), well, fixture(id, group, x, z, block,
states, dy), marker(id, set, x, z, block, dy), barrier(x0,y0,z0, x1,y1,z1, block, { closed,
openFlag, openBlock, onlyAir })`. Block ids: `minecraft:` + name; look them up
(`lookup.mjs blocks <text>`, `lookup.mjs block <id>` for states); lint checks every id and state.

**story.js** (pure data; `site(id, dx, dz)` from `./geo.js` gives a standing spot):
`WORLD = { title, intro: [..], victory: { title, sub, text } }`, `JOURNAL`, `KIT`, `REWARDS = { key:
{ armor: [[slot, id]], items: [spec] }, win: {...} }`, `NPCS = { id: { name, pos, yaw } }`,
`CAMPS = [{ land, name, pos: site("camp0", 0, 4), r: 9 }]` (one per land, in order), `FIGHTS`,
`CHAPTERS = [{ land, title, twist, steps }]`, `SIDE`, `TALK`.
- Steps: `talk { npc, choices? }` · `reach { camp }` · `fight { fight }` · `flag { flag, mechanic, at: [x, z] }`;
  each with `short` (≤ 8 words) and `text` (what and where); optional `reward`, `gate: i` (opens
  land i+1: the last step of every land but the last needs it), `barrier`, `after`.
- `choices: [{ button, wrong?: "hint", flag?, after? }]` = a riddle or a decision without code.
- Side quests `{ id, land, giver, type, title, text, reward }`: `collect { set, n, item }` (MARKERS),
  `kill { mobs, n }`, `fight { fight }` (trigger "side"), `flag { flag, at }`.
- `TALK[npc]["ch.st"]` while that step is active, `"ch.*"` for the chapter, `"*"`, `"done"`.
- `FIGHTS.id = { land, trigger: "step"|"auto"|"side"|"manual", center: [x, z], radius, spawns:
  [[x, z]], waves: [[{ type, count, name, hp }]] | boss: { type, name, hp, at, phases, moves, heads,
  respawn, heal } (07 "Boss moves"), arena?,
  after? }`.

**mechanics.js:** section 4. Recipes: `lookup.mjs recipe M<n>`.

## 6. Rules that come from real bugs

1. Walkable = steps ≤ 1 block with 2 blocks of air (5 under arches); geocheck checks roads,
   stairs, tunnels and rivers; build on `siteY`/`ground` of the spot itself.
2. Every block a mechanic uses is a `FIXTURE`; every block that changes is a `BARRIER`; never
   change blocks from a handler (a reset would not restore them).
3. Monsters only from `FIGHTS`.
4. A new script file needs a server restart, not `reload`.
5. Tested means played: a mechanic is tested only when its blocks were found and its real trigger
   ran. `dbg flag`, `goto`, and teleporting past an obstacle or between the places of a timed step
   prove nothing.

## 7. Testing (details: 09-testing.md)

Everything in the **foreground**, one command at a time, with a long timeout. Never run tests in
the background and never poll them with sleep loops or monitors.
```bash
tools/worldkit/testserver.sh start <id> --fresh     # waits until built and joinable (≤ 15 min)
tools/worldkit/bot.sh start                         # TestBot joins
export MC=mc-<id>-test PREFIX=<p>                   # in every new shell: mc.sh/dbg.sh refuse without it
tools/worldkit/mc.sh effect TestBot resistance 99999 255 true
tools/worldkit/dbg.sh selftest                      # must end "N passed, 0 failed"
bash tools/<id>-playthrough.sh                      # real triggers, see below
tools/worldkit/dbg.sh reset && tools/worldkit/dbg.sh selftest    # again 0 failed
tools/worldkit/bot.sh stop; tools/worldkit/testserver.sh clean <id>
```
The playthrough script uses `tools/worldkit/play.sh` (its header lists the helpers and a full
example): `talk`, `answer`, `press` (buttons, levers, event plates), `stand` (plates and zones
checked by position), `arrow` (targets), `walk` (waits the real walking time: use it for every
timed step), `winfight`, `expect <ch.st|done>` after every step, `summary`. Co-op steps: a second
bot (`bot.sh start 19242 Bot2`, pass `Bot2` to `stand`/`walk`), and one more run with TestBot
alone to prove every solo way. A full run takes ~10 minutes (`walk` waits): run the whole script
twice at the end (one bot, two bots); after fixing something, re-run only that chapter (start it
with `dbgq goto <chapter> 0`, then the chapter's lines). After a script change: `mc.sh reload`;
after a map or structure change: `testserver.sh start <id> --fresh` again.


## 8. Tools

`new-world.sh`, `lint.mjs`, `geocheck.mjs`, `terrain.mjs` (the ground around a site as a height map:
`node tools/worldkit/terrain.mjs addon/<id>_bp <site>` - use it before you build, instead of probe scripts), `lookup.mjs` (`api`, `block`, `blocks`, `item`,
`entity`, `effect`, `enchant`, `cmd`, `mob`, `recipe`), `testserver.sh`, `bot.sh`, `mc.sh`,
`dbg.sh` (`step state selftest goto tp fight win press answer flag col map mobs gear reset`),
`play.sh`, `upgrade.sh` (rewrites the engine from the template); ready-made buildings with their
cards: `tools/worldkit/prefab/lib/` (03 M26). Usage: run without arguments.

## 9. Reference: open a section only when you need it

| Need | Command |
|---|---|
| a mechanic's code | `node tools/worldkit/lookup.mjs recipe M12` |
| the worked scenario example | `sed -n '/^## 9/,$p' docs/worldbuilding/02-story-design.md` |
| story sources, upgrade recipe for weak steps | `sed -n '/^## 1\./,/^## 2\./p;/^## 5\./,/^## 6\./p' docs/worldbuilding/02-story-design.md` |
| map and structure details (water, stairs, slices) | `docs/worldbuilding/04-terrain.md` (130 lines) |
| doors, walls, transformations, repairs | `docs/worldbuilding/06-changing-blocks.md` |
| fights in detail | `docs/worldbuilding/07-fights.md` |
| a strange bug | `grep -n -i "<word>" docs/worldbuilding/10-gotchas.md` |
| a Script API name | `node tools/worldkit/lookup.mjs api Entity.teleport`, `api-search <text>` |
