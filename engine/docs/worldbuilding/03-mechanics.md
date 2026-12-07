# 03 — Mechanics catalog: proven, simple, fun

**Read this when:** you choose what players will do in a quest step, or you build that step.
**Rule:** pick mechanics from this list. They are the ones that are both fun and cheap in Bedrock
with this framework. Prefer ★ and ★★ mechanics. Allow at most one ★★★ mechanic per world.

Cost: ★ means under ~40 lines, reusing existing code. ★★ means 40–120 lines, with a timer or
events. ★★★ means a new system, or depending on mob AI.

## Why these mechanics are fun (game design in one paragraph)

Good mechanics give players: **a clear goal** (they know what to do), **visible progress**
(counter, sound, particles), **a reason to move** (to a place, a view, a secret), **mastery** (the
same mechanic comes back harder: teach, test, twist), **togetherness** (two people must
cooperate), and **a payoff** (the world changes, a new tool, a new area). Locks and keys, holding
a zone, two keys at once, a guide talking a walker through a maze, and a race against rising water
have worked in many games for decades. Each costs only a few dozen lines here.

## Summary table

| # | Mechanic | Family | Fun | Co-op | Cost |
|---|---|---|---|---|---|
| M1 | Lock and key | EXPLORE | ●●○ | ●○○ | ★ |
| M2 | Two keys at once (plates/levers) | COOP | ●●● | ●●● | ★★ |
| M3 | Hold the zone (more players = faster) | FIGHT | ●●● | ●●● | ★★ |
| M4 | Waves with a goal / boss with phases | FIGHT | ●●● | ●●○ | ★★ (exists) |
| M5 | Lever pattern | PUZZLE | ●●○ | ●○○ | ★ |
| M6 | Riddle or code door (answer in a form) | PUZZLE | ●●○ | ●●○ (split clues) | ★ (talk choices) |
| M7 | Collectibles with a payoff | EXPLORE | ●●○ | ●○○ | ★ (exists) |
| M8 | Archery targets | FIGHT/PUZZLE | ●●● | ●●○ | ★ |
| M9 | Role tools: break cracked stone, place planks on supports | COOP/MOVE | ●●● | ●●● | ★★ |
| M10 | Race against rising water/lava | MOVE | ●●● | ●●○ | ★★ |
| M11 | Parkour with checkpoints | MOVE | ●●○ | ●○○ | ★ |
| M12 | Sneak past the sleeping guardian | PUZZLE/MOVE | ●●● | ●●○ | ★★ |
| M13 | Carry the relic (slow carrier, others protect) | COOP | ●●○ | ●●● | ★★ |
| M14 | Light carrier in the dark | COOP | ●●● | ●●● | ★★ |
| M15 | Guide and walker (safe tiles) | COOP/PUZZLE | ●●● | ●●● | ★★ |
| M16 | Split paths (A opens B's door, B opens A's) | COOP | ●●○ | ●●● | ★★ |
| M17 | Sound sequence (repeat the melody) | PUZZLE | ●●○ | ●●○ | ★★ |
| M18 | Choice with a consequence | STORY | ●●○ | ●●○ | ★ (talk choices) |
| M19 | The world transforms | STORY | ●●● | ●●○ | ★ |
| M20 | Pet companion | STORY | ●●● | ●○○ | ★★ |
| M21 | Boat ride | MOVE | ●●○ | ●●○ | ★ |
| M22 | Shop with tokens | STORY | ●●● | ●●○ | ★★ |
| M23 | Resource meter (cold, water, corruption) | MOVE | ●●○ | ●●○ | ★★ |
| M24 | Night-only events | EXPLORE | ●●○ | ●○○ | ★ |
| M25 | Mini-contest between chapters | STORY | ●●○ | ●●● (friendly rivalry) | ★★ |
| M26 | A ready-made building as a story place (haunted house, castle, dungeon) | EXPLORE + any | ●●● | ●●○ | ★★ |
| M27 | Switch path: a guide raises the stones the walker steps on | COOP/PUZZLE | ●●● | ●●● | ★ (engine) |
| M28 | Arrow switch: a shot swaps two walls | PUZZLE/COOP | ●●● | ●●○ | ★ |
| M29 | Hot and cold: a hidden treasure, "теплее/горячо" | EXPLORE | ●●● | ●●○ | ★ |
| M30 | The trail: marks appear one by one | EXPLORE/MOVE | ●●○ | ●○○ | ★ |

**Avoid these (too complex or unreliable):** NPCs that walk a route (escort with pathfinding),
real redstone contraptions, dialogue trees deeper than 2 levels, stealth that depends on mob AI,
precise jumps (4-block gaps, neo jumps), crafting or survival hunger, long waiting timers
(>2 min), inventory-management puzzles, monsters chasing players across long distances, puzzles
that need exact physics (sand, water flow).

## The hooks every mechanic uses

A mechanic lives in `scripts/mechanics.js`, its blocks in `scripts/structures.js`, and it talks to
the story only through **flags**. Always the same pattern:

```js
// structures.js: 1) every block the mechanic needs, one entry per block
//   fixture(id, group, x, z, block, states, dy): y is the ground at (x, z), dy blocks higher
export const FIXTURES = [
  fixture("bell0", "bells", 200, -12, "minecraft:stone_button", { facing_direction: 1 }, 1), // on a 1-high post
  fixture("bell1", "bells", 206, -12, "minecraft:stone_button", { facing_direction: 1 }, 1),
];

// mechanics.js: 2) the handler of the group; 3) mem() for its progress; 4) counter + flag
import { setFlag, hasFlag, setFlagProgress, step, mem } from "./campaign.js";
import { FIXTURES } from "./structures.js";
import { everyone, sound, title, tellAll, dist2, ow } from "./util.js";
export const HANDLERS = {};
export const TICKS = [];

HANDLERS.bells = (block, player, f) => {
  if (hasFlag("bells") || step()?.flag !== "bells") return;   // only while its step is active
  const rung = mem().rung || (mem().rung = new Set());
  rung.add(f.id);
  setFlagProgress("bells", `${rung.size}/2`);                  // sidebar and action bar
  sound(player, "note.bell");
  if (rung.size === 2) setFlag("bells");                       // step { type: "flag", flag: "bells" } completes
};
```

1. **`FIXTURES`** (structures.js): buttons, targets, pressure plates, levers, note blocks. The
   engine places them with the whole world loaded, `dbg selftest` checks each one, a reset puts
   them back. Build what they stand on (a post, a wall) in a structure.
2. **`HANDLERS[group](block, player, fixture)`**: runs when a player pushes a button, steps on a
   plate, hits a target or pulls a lever **of that group**. You don't subscribe to these events.
   `dbg press <fixture id>` runs the same handler with the real block (09). Every group needs a
   handler; `HANDLERS.x = () => {}` is fine for blocks a tick checks instead.
3. **`mem()`**: memory for progress (hits, notes so far); it empties after a reset. Don't keep
   progress in your own global variables.
4. **`setFlag(id)`**: the mechanic is done; saved, survives restarts. A step `{ type: "flag",
   flag, at: [x, z] }` completes, a barrier with `openFlag` opens, a side quest
   `{ type: "flag", flag }` completes. **`setFlagProgress(id, "2/4")`** shows a counter.

**Never write the action bar yourself:** the engine rewrites it every second. Counters go through
`setFlagProgress`; one-time events through `title(p, text, sub)` or a chat line.

`TICKS.push(fn)` runs `fn` once per second (zones, timers, plates checked by position, carriers).
`export function init() { ... }` runs once at start: subscribe to other events there
(`world.afterEvents.itemUse`, `playerInteractWithBlock`, `playerBreakBlock`...;
look them up: `lookup.mjs api-search AfterEvent`).

Helpers from `util.js`: `everyone()`, `dist2(a, b)` (horizontal distance), `title(p, text, sub)`,
`sound(p, id, pitch)`, `tellAll(msg)`, `giveItem(p, spec)`, `makeItem(spec)`, `countNamed(p, name)`,
`removeNamed(p, name, n)`, `ow()` (the overworld), `PFX` (your prefix), `log(msg)`. From
`campaign.js`: `setFlag, hasFlag, setFlagProgress, step, state, mem, choiceOf`. From `combat.js`:
`startFight(id)` (a FIGHTS entry with trigger `"manual"`), `isActive(id)`. From `geo.js`:
`ground(x, z)`, `site(id, dx, dz)`, `SITES`. A player stands in a zone when
`dist2(p.location, c) <= r && Math.abs(p.location.y - c.y) < 4`.

Anything your mechanic spawns (a pet, a carried lantern-bearer, a boat) gets the tag
`${PFX}_tmp`, so a reset removes it. Monsters only come from FIGHTS (07).

**Timed mechanics must work for one player.** A window ("press within 8 s", "both plates within
5 s"), a countdown or a race is measured against **walking**: 4.3 blocks per second, slower
uphill. For one player the window must be at least 1.5 × the time to walk between the places
(60 blocks → ≥ 21 s), or the code has a solo branch (`everyone().length === 1` → a longer window,
or one place is enough). Test it with `play.sh walk`, never with a teleport (09).

**Feedback is not optional.** Every bit of progress needs a sound, a counter and particles where
something changed (`ow().spawnParticle("minecraft:villager_happy", loc)`).

## Recipes

### M1 Lock and key ★
Find a named item, bring it to the gate. Co-op variant: the key comes in two halves, and both
holders must stand at the gate.
```js
const KEY = { id: "tripwire_hook", name: "§6Ключ от склепа", keep: true, lock: true };
function keyTick() {
  if (hasFlag("crypt")) return;
  for (const p of everyone()) if (countNamed(p, KEY.name) && dist2(p.location, GATE) < 4) {
    removeNamed(p, KEY.name); setFlag("crypt"); sound(p, "random.door_open"); title(p, " ", "§aСклеп открыт");
  }
}
```
The key comes from a marker (M7), a fight reward, or an NPC. `keep` plus `lock` mean it is never
lost.

### M2 Two keys at once ★★
Two (or three) pressure plates 15–30 blocks apart, out of sight of each other. All of them must be
held at the same moment. Count **players standing on the plate blocks**; it is more reliable than
plate events.
```js
// structures.js FIXTURES: fixture("plate0", "vault", 210, 30, "minecraft:stone_pressure_plate"),
//                         fixture("plate1", "vault", 236, 30, "minecraft:stone_pressure_plate")
const on = (pl) => everyone().some((p) => Math.floor(p.location.x) === pl.x && Math.floor(p.location.z) === pl.z && Math.abs(p.location.y - pl.y) < 1.5);
function twoKeysTick() {
  if (hasFlag("vault")) return;
  const plates = FIXTURES.filter((f) => f.group === "vault");
  const need = Math.min(plates.length, everyone().length); // solo fallback: 1 plate is enough
  const held = plates.filter(on).length;
  setFlagProgress("vault", `${held}/${need}`);
  if (held >= need) { setFlag("vault"); for (const p of everyone()) sound(p, "random.levelup"); }
}
TICKS.push(twoKeysTick);
HANDLERS.vault = () => twoKeysTick(); // a plate push checks at once
```
Variant: levers (they stay down), with a 5-second window. Store the tick at which each lever was
pulled, and pass when all of them were pulled within 100 ticks.

### M3 Hold the zone ★★
Stand inside a circle until a bar fills, while waves attack. More players inside means a faster
fill. Combine it with a wave fight (07): `startFight(id)` at the start, `stopFight(id, true)` at
the end.
```js
const ZONE = { x: 300, y: -53, z: 0, r: 5, need: 60 }; // 60 "player-seconds"
function zoneTick() {
  if (hasFlag("altar") || step()?.flag !== "altar") return;
  const inside = everyone().filter((p) => dist2(p.location, ZONE) <= ZONE.r && Math.abs(p.location.y - ZONE.y) < 4);
  const charge = (mem().charge = Math.min(ZONE.need, (mem().charge || 0) + inside.length));
  setFlagProgress("altar", `${Math.round((100 * charge) / ZONE.need)}%${inside.length ? "" : " §c(встаньте в круг!)"}`);
  ow().spawnParticle("minecraft:villager_happy", { x: ZONE.x, y: ZONE.y + 1, z: ZONE.z });
  if (charge >= ZONE.need) setFlag("altar");
}
TICKS.push(zoneTick);
```

### M4 Waves with a goal, boss with phases ★★
These already exist in `combat.js`. See 07-fights.md. Give every fight a goal: survive until dawn,
protect, destroy the totems, a boss whose phase changes add monsters. A fight with no goal other
than "kill everything" scores low.

### M5 Lever pattern ★
Four levers; the right combination is shown somewhere in the world (banners, a painting, lit and
unlit lamps). Teach it with a hint ("2 of 4 correct"), then repeat it without the hint.
```js
// structures.js FIXTURES: 4 levers, group "pattern" (lever states: lookup.mjs block lever)
const WANT = [true, false, true, true];
HANDLERS.pattern = () => {
  if (hasFlag("pattern")) return;
  const levers = FIXTURES.filter((f) => f.group === "pattern");
  const right = levers.filter((f, k) => (ow().getBlock(f)?.permutation.getState("open_bit") === true) === WANT[k]).length;
  setFlagProgress("pattern", `${right}/${levers.length}`);
  if (right === levers.length) setFlag("pattern");
};
```

### M6 Riddle or code door ★
A talk step with `choices` (05): the TALK text asks, each button is an answer, wrong ones have
`wrong: "hint"` (no penalty). No mechanic code needed. **The answer must not be printed** next to
the question: put the clue where players must find it (a sign in another room, a picture, a
melody), or split it: each player finds a different part (co-op), and a solo player finds all.
The answer is never a name from the story (the hero, an NPC, the world) - lint fails both. Rules
and examples: 02 §6 "Riddles".
```js
{ type: "talk", npc: "door", short: "Ответь Двери", text: "Каменная Дверь задаёт загадку.",
  choices: [{ button: "Ключ", wrong: "§7Дверь молчит. Подсказка в склепе." }, { button: "Тень" }, { button: "Вода", wrong: "§7Нет." }] },
// TALK: "Днём за мной ходит, ночью пропадает. Кто я?" - the answer (Тень) is not in any text
```
A lectern or button instead of an NPC: a fixture whose handler opens an `ActionFormData` form
(`showForm(player, form)` from util.js) and calls `setFlag` on the right answer.

### M7 Collectibles with a payoff ★
These already exist: `MARKERS` (structures.js, `marker(...)`) plus a `collect` side quest
(story.js, 05). Use 3–6 items in
interesting places: on a roof, behind a waterfall, at a view point. Show sparkles within 8
blocks, a counter, and a lore line per item. Pay off with a reward **and** a story reveal.

**As a MAIN step** ("find 3 logs" before the story goes on): there is no main `collect` step type. Use a `flag` step,
markers of one set, and a tick that counts the found ones (the engine marks a found marker in `state().got[id]`):
```js
// story.js, in the chapter's steps:
{ type: "flag", flag: "logs", mechanic: "M7", at: [40, -16], short: "Найди три бревна", text: "..." },
// structures.js:
export const MARKERS = [marker("log0", "logs", 25, -4, "minecraft:oak_log"), marker("log1", "logs", 40, -16, "minecraft:oak_log"),
                        marker("log2", "logs", 91, 10, "minecraft:oak_log")];
// mechanics.js:
import { setFlag, hasFlag, setFlagProgress, step, mem, state } from "./campaign.js";
import { MARKERS } from "./structures.js";
import { tellAll } from "./util.js";
const LINES = { log0: "Бревно за кустами!", log1: "Бревно с пригорка!", log2: "Бревно у ручья!" };
function logsTick() {
  if (hasFlag("logs") || step()?.flag !== "logs") return;
  const got = MARKERS.filter((m) => m.set === "logs" && state().got[m.id]);
  const seen = mem().logsSeen ?? (mem().logsSeen = new Set());
  for (const m of got) if (!seen.has(m.id)) { seen.add(m.id); tellAll(LINES[m.id]); }
  setFlagProgress("logs", `${got.length}/3`);
  if (got.length === 3) setFlag("logs");
}
TICKS.push(logsTick);
```
**A guarded item** ("spiders guard one log"): a fight near that marker, `trigger: "manual"`, started by a tick when a
player comes within ~9 blocks while the step is active (`startFight("logGuard")` from combat.js, once: remember it in
`mem()`); or `trigger: "auto"` if it may start before the step. Playthrough: walk the bot to each marker
(`tpto x y z` next to it), then `expect step <next>`.

### M8 Archery targets ★
Put `minecraft:target` blocks on cliffs, on moving-looking spots, or on two balconies (co-op).
Hit them all to win; a target that was hit turns into a glowstone block.
```js
// structures.js FIXTURES: fixture("t0", "targets", x, z, "minecraft:target", undefined, 3), ... (on a wall or post)
HANDLERS.targets = (block, player, f) => {
  const hits = mem().hits || (mem().hits = new Set());
  if (hits.has(f.id)) return;
  hits.add(f.id);
  block.setType("minecraft:glowstone");
  const all = FIXTURES.filter((x) => x.group === "targets").length;
  setFlagProgress("targets", `${hits.size}/${all}`);
  if (player?.typeId === "minecraft:player") sound(player, "random.orb");
  if (hits.size === all) setFlag("targets");
};
```
The source of a target hit is the arrow's shooter. A reset puts the targets back (they are
fixtures). An arrow stuck in a target blocks further hits on it, so turning the target into
another block is also a good way to clear it. Test: see 09, "proof of play".

### M9 Role tools: break and build in Adventure mode ★★
In Adventure mode, an item may break or be placed on **listed** blocks. This turns a world into a
building puzzle without breaking the map.
```js
const pick = makeItem({ id: "iron_pickaxe", name: "§fКирка горняка", keep: true });
pick.setCanDestroy(["minecraft:cracked_stone_bricks"]);         // only this block can be mined
const planks = makeItem({ id: "oak_planks", name: "§fДоски моста" }, 12);
planks.setCanPlaceOn(["minecraft:spruce_log", "minecraft:oak_planks"]); // only on the marked supports and on placed planks
```
Count progress with `world.afterEvents.playerBreakBlock` and `playerPlaceBlock` (subscribe in
`init()`, check the location). Give the tools to **different** players (roles). Reset must
restore what was broken and remove what was placed: make the breakable wall a barrier
`barrier(..., "minecraft:cracked_stone_bricks", { closed: true })` and the gap where planks go a
barrier `barrier(..., "minecraft:oak_planks", { closed: false })`: a reset writes both start
states back (06).

### M10 Race against rising water or lava ★★
After a trigger (the crystal is taken), raise a liquid layer every N ticks along an escape path
with checkpoints (`setSpawnPoint`). Reaching the exit zone sets the flag. A death restarts the run:
reset the liquid level and teleport everyone to the last checkpoint. Be fair: time =
path length ÷ 4 blocks/s × 1.5. Use water for children (not lava), so the penalty is respawning,
not losing items. Lower the liquid again after success (`fill ... air replace water`).

### M11 Parkour with checkpoints ★
Short sections of 8–15 jumps over **water or a pit at least 2 deep** (never void): stones 1 block
apart (a 1-block gap) or 2 apart, each step up at most 1. Without the water or pit it is a walk:
players step around the stones. A checkpoint (a gold block) every 4–5 jumps counts **only when a
player stands on it**, and becomes their spawn; falling into the water costs a swim back.
```js
// structures.js: the pond is part of the course; stones stand 1 above the water surface
// for (let x = 150; x <= 190; x += 2) at(x, waterY + 1, 12, x % 10 === 4 ? "minecraft:gold_block" : "minecraft:mossy_cobblestone");
const CPS = [{ x: 154, y: -58, z: 12 }, { x: 164, y: -58, z: 12 }, { x: 174, y: -58, z: 12 }];   // y = the stone's top + 1
const onStone = (p, c) => Math.floor(p.location.x) === c.x && Math.floor(p.location.z) === c.z && Math.abs(p.location.y - c.y) < 0.6;
function hopsTick() {
  if (hasFlag("hops") || step()?.flag !== "hops") return;
  const m = mem();
  const c = CPS[m.cp ?? 0];
  const p = everyone().find((q) => onStone(q, c));
  if (!p) return;
  m.cp = (m.cp ?? 0) + 1;
  for (const q of everyone()) q.setSpawnPoint({ dimension: q.dimension, x: c.x + 0.5, y: c.y, z: c.z + 0.5 });
  setFlagProgress("hops", `${m.cp}/${CPS.length}`);
  if (m.cp === CPS.length) setFlag("hops");
}
TICKS.push(hopsTick);
```
Make the water a site with `base` below the land, or a land with `water` (04), so geocheck and
the map agree. lint v3.3 finds the stones (3+ blocks over water or a drop) near the step's `at`
and fails when the ground between them is dry and leads back up to the banks (a fall costs
nothing: stones on a meadow, a shallow trench with a ramp). It warns when a swimmer reaches the
far end, and when the text calls the stones the only way but the land goes round them. Test: `stand` on each checkpoint (the bot cannot jump; geocheck and `col` prove the
gaps are 1–2 blocks).

### M12 Sneak past the sleeping guardian ★★
Within radius R of a sleeping giant (a named mob with slowness 255), every player must sneak.
Anyone who sprints or walks without sneaking wakes it: a roar, then **everyone** is teleported
back to the start (no damage). Reaching the far side sets the flag.
```js
const near = everyone().filter((p) => dist2(p.location, GIANT) < 14);
if (near.some((p) => !p.isSneaking)) { for (const p of everyone()) { p.teleport(START); sound(p, "mob.ravager.roar"); } }
```
Show a warning title at the edge of the zone: "§7Тсс! Крадитесь (присядьте)".

### M13 Carry the relic ★★
The holder of a named item is slowed; the others protect. The relic can be passed only at a camp
(`inCamp(p)` from campaign.js). If its holder leaves, it jumps to someone online.
```js
const RELIC = { id: "heart_of_the_sea", name: "§bСердце моря", keep: true, lock: true };
function relicTick() {
  if (!hasFlag("relic_taken") || hasFlag("relic_home")) return;
  const holders = everyone().filter((p) => countNamed(p, RELIC.name));
  if (!holders.length && everyone().length) giveItem(everyone()[0], RELIC);   // never lost
  for (const p of holders) p.addEffect("slowness", 30, { amplifier: 0, showParticles: false });
  // attackers: a FIGHTS entry with trigger "manual", started once: if (!isActive("ambush")) startFight("ambush")
}
TICKS.push(relicTick);
```

### M14 Light carrier in the dark ★★
In a dark area, players farther than 6 blocks from the lantern carrier get `darkness` (refresh it
each second for 2 s). The carrier cannot fight well (give them only the lantern), so the others
protect them. With one player, that player carries the lantern and the darkness is lighter.
**Give the lantern to one player** (`giveItem(everyone()[0], LANTERN)` in the mechanic, and again
to someone online if its holder leaves), never as a `REWARDS` entry: a reward goes to everyone,
and then everybody is a carrier. Make the dark place long enough to matter (a cave or a forest of
60+ blocks with something to find or avoid), not a 15-block tunnel.
```js
const carrier = everyone().find((p) => countNamed(p, LANTERN.name));
for (const p of everyone()) if (inDarkArea(p) && (!carrier || dist2(p.location, carrier.location) > 6)) p.addEffect("darkness", 50, { showParticles: false });
```

### M15 Guide and walker ★★
A floor of identical tiles, where only a hidden path is safe. The path is drawn on a wall map on
a balcony that overlooks the room, so one player reads it aloud while the other walks. Stepping on
a wrong tile teleports the walker back to the start with a "fwoosh" sound. Check the block under
each player in the room every second. Solo fallback: the same map hangs at the room's entrance.

### M16 Split paths ★★
Two corridors. A plate in corridor A opens the door of corridor B (a barrier with
`openFlag: "doorB"`, 06), and the plate in B opens A (`setFlag("doorA")`). They meet again in the next room. With one
player, both doors open from the first plate.

### M17 Sound sequence ★★
A "listen" button plays a melody of **8–10 notes on 4–5 note buttons** (so notes repeat; each note at
most 3 times); players repeat it on the note buttons (fixtures of one group) in the same order.
The listen button can be pressed again at any time - a long melody is learned by listening twice. Make it **readable** (the playtested version that children understood):
- each note has its own lamp (a post next to its button) that **lights up while the note sounds**,
  both when the melody plays and when a player presses that note;
- while the melody plays the note buttons do nothing; when it ends, a title says what to do
  ("Теперь ты! Нажми кнопки по порядку"); the panel shows "0/9" .. "9/9";
- the answer is judged **after all the notes**, not on the first wrong one: a wrong melody gives a
  low buzz, the title "Не та мелодия. Послушай ещё раз!" and the counter back to 0; the right one
  plays a fanfare.
**The order is heard and seen on the lamps, never written** (a written order is a reading task), and
never found by trial and error. Co-op: the note buttons stand on two sides of a wall, so players
call the notes to each other; a solo player gets all the notes in one place.
```js
// structures.js: fixture("listen", "listen", ...), fixture("note0".."note3", "notes", ...) (4-5 buttons), and
// export const LAMP = [{ x, y, z, off: "minecraft:..." }, ...]  // one lamp block per note, its unlit block
// imports: system from "@minecraft/server"; soundAll, title, everyone, ow from "./util.js"; LAMP from "./structures.js"
const TUNE = [2, 0, 3, 1, 2, 0, 1, 3, 2], PITCH = [0.7, 0.9, 1.1, 1.4];   // 9 notes, each at most 3 times
const open = () => step()?.flag === "tune" && !hasFlag("tune");
const put = (i, id) => { try { ow().getBlock(LAMP[i])?.setType(id); } catch {} };
let playing = false;
function light(i, ticks) { put(i, "minecraft:sea_lantern"); soundAll("note.harp", PITCH[i]); system.runTimeout(() => put(i, LAMP[i].off), ticks); }
HANDLERS.listen = () => {
  if (!open() || playing) return;
  playing = true; mem().tune = []; setFlagProgress("tune", `0/${TUNE.length}`);
  TUNE.forEach((n, k) => system.runTimeout(() => light(n, 14), 10 + k * 20));
  system.runTimeout(() => { playing = false; everyone().forEach((p) => title(p, " ", "§eТеперь ты! Нажми кнопки по порядку", 50)); }, 10 + TUNE.length * 20);
};
HANDLERS.notes = (block, player, f) => {
  if (!open() || playing) return;
  const n = Number(f.id.slice(4)), got = mem().tune || (mem().tune = []);
  light(n, 8); got.push(n); setFlagProgress("tune", `${got.length}/${TUNE.length}`);
  if (got.length < TUNE.length) return;
  const good = got.every((v, k) => v === TUNE[k]);
  mem().tune = []; playing = true;
  system.runTimeout(() => {
    playing = false;
    if (good) { setFlag("tune"); soundAll("random.levelup"); return; }
    soundAll("note.bass", 0.5); setFlagProgress("tune", `0/${TUNE.length}`);
    everyone().forEach((p) => title(p, " ", "§6Не та мелодия. Послушай ещё раз!", 60));
  }, 14);
};
```

### Underwater stage (only where the story has water) ★★
One region of the world may be **fully under water** (Садко's sea kingdom, a sunken town): the plan
marks that site `underwater: true`. Tested on a server (2026-12-06):
- **The lake** comes from `shape()` in map.js. The world floor is ~h -3, so a deep lake is built UP:
  floor at h -2, water up to h 7 (9 deep), held by a raised bank (h 8) that slopes down outside.
- **No air loss:** a tick gives `water_breathing` (and `night_vision`, to see far) to everyone in
  the zone; it lasts 3 s, so it ends soon after they leave.
- **Under water work:** buttons, levers, pressure plates (FIXTURES) and markers (`sea_pickle`,
  `prismarine`, `sea_lantern`...) on the lake floor; a fight step with `drowned` (spawns in the lake).
  NPCs stand on the shore or a pier, not in the water.
- **Playthrough:** `tpto x y z` to the lake floor works (lint counts swimming as reachable).
```js
// map.js
export const LAKE = { x: 80, z: -30, r: 10, floor: -2, top: 7 };
export function shape(x, z, c) {
  const d = Math.hypot(x - LAKE.x, z - LAKE.z);
  if (d <= LAKE.r) return { ...c, h: LAKE.floor, fluid: "water", fluidTop: LAKE.top };
  if (d <= LAKE.r + 2) return { ...c, h: LAKE.top + 1, fluid: undefined, fluidTop: undefined };
  if (d <= LAKE.r + 11) { const h = LAKE.top + 1 - Math.round(d - LAKE.r - 2); if (h > c.h) return { ...c, h }; }
  return c;
}
// mechanics.js (imports: everyone from "./util.js", LAKE from "./map.js")
TICKS.push(() => {
  for (const p of everyone()) if (Math.hypot(p.location.x - LAKE.x, p.location.z - LAKE.z) <= LAKE.r + 3) {
    try { p.addEffect("water_breathing", 60, { showParticles: false }); p.addEffect("night_vision", 260, { showParticles: false }); } catch {}
  }
});
```
Keep roads and other sites away from the bank; a stair or a pier leads down into the water.

### M18 Choice with a consequence ★
A talk step with two `choices` that both finish it, each with its own `flag` ("Отпустить вора" →
`flag: "spared"`, "Сдать страже" → `flag: "jailed"`). Later: TALK texts per chapter, a barrier
with `openFlag: "spared"` (the thief opens a shortcut), or a mechanic that checks
`hasFlag("spared")`. Keep it to 1–3 choices per world, and make each one felt later.

### M19 The world transforms ★
After a success, change the place for good: ice becomes water, a dry riverbed fills, a burnt
field blooms, a broken bridge appears. Make each change a barrier that opens with a flag:
`barrier(x0, y0, z0, x1, y1, z1, "minecraft:packed_ice", { openFlag: "spring", openBlock: "minecraft:water" })`.
The engine applies it when the chunk is loaded (also after a restart) and puts it back on reset
(06). Several boxes = several barriers with the same `openFlag`.

### M20 Pet companion ★★
A tamed wolf (or cat, parrot) that follows a player. Children love it. Spawn it in `init()` or a
tick when its chunk is loaded and it is missing, held still until found:
```js
// imports: world from "@minecraft/server", site from "./geo.js", PFX and ow from "./util.js"
const SPOT = site("grove", 0, 0);
function petTick() {
  if (hasFlag("pet_found")) return;
  if (!ow().isChunkLoaded(SPOT) || ow().getEntities({ tags: [`${PFX}_tmp`, `${PFX}_pet`] }).length) return;
  const w = ow().spawnEntity("minecraft:wolf", SPOT);
  w.addTag(`${PFX}_tmp`); w.addTag(`${PFX}_pet`); w.nameTag = "§eДружок";
  w.addEffect("slowness", 20 * 3600, { amplifier: 255, showParticles: false });
}
TICKS.push(petTick);
export function init() {
  world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
    if (!target.hasTag(`${PFX}_pet`) || hasFlag("pet_found")) return;
    target.removeEffect("slowness"); target.getComponent("minecraft:tameable")?.tame(player); setFlag("pet_found");
  });
}
```

### M21 Boat ride ★
A river from map.js `RIVERS` (04: the banks slope so players can climb out anywhere), and a dock
with a boat (spawn one in a tick when no boat is near the dock, tagged `${PFX}_tmp`). Add obstacles:
low arches to duck under, archers on the banks that really shoot (co-op: one player rows, one
shoots). The exit zone sets the flag.
**Getting out is the part that breaks:** a player leaves a boat or the water only onto a block
at most 1 above the water surface. RIVERS banks do this for you; a dock you build must stand at
the water surface + 1. Add the crossing as a `swim: true` walk to `WALK_CHECKS` (04).

### M22 Shop with tokens ★★
Side quests pay in a named token item ("§eМонета Гильдии"). An NPC shop form lists 4–6 goods
(potions, a better bow, a pet, cosmetics). `removeNamed(p, TOKEN, price)` then `giveItem`. This
gives side quests a purpose, and children love choosing.

### M23 Resource meter ★★
A per-player value (cold, thirst, darkness) that rises outside safe spots and drops in camps or at
sources. At thresholds: a message, slowness, then a short darkness. Never death. Keep it in
`mem()` per player name; show it with `setFlagProgress` while its step is active.
```js
// inCamp from "./campaign.js"; nearFire(p) is your own check (dist2 to a campfire you built)
function coldTick() {
  const cold = mem().cold || (mem().cold = {});
  for (const p of everyone()) {
    const c = (cold[p.name] = Math.max(0, Math.min(100, (cold[p.name] ?? 0) + (inCamp(p) || nearFire(p) ? -5 : 1))));
    if (c >= 60) p.addEffect("slowness", 30, { amplifier: 0, showParticles: false });
    if (c >= 90 && c % 10 === 0) p.addEffect("darkness", 40, { showParticles: false });
  }
  setFlagProgress("pass", `холод ${Math.max(...everyone().map((p) => cold[p.name] ?? 0))}%`);
}
```

### M24 Night-only events ★
Some things exist only at night: a ghost bridge (barrier open while `isNight()`), ghosts that tell
a secret, a door that opens under the moon. Let players skip waiting: a camp bed or an NPC
"rest until night" (`world.setTimeOfDay(13000)`).

### M25 Mini-contest ★★
Between chapters: an archery contest (M8 with per-player scores), a boat race (M21 with times),
fishing. Keep a per-player score on the sidebar, announce the winner, and reward everybody
(first place gets a cosmetic: a named hat).

### M26 A ready-made building as a story place ★★
A whole building (a woodland mansion, ...) from `tools/worldkit/prefab/lib/<name>/` (`ls` it: each has a
`SOURCE.md`; new ones are cut from a generated world or imported from a download, prefab/README.md): the game
places it, your mechanics make it a story. **Read its `card.txt` first** (floors, rooms with their middle
spot, openings with width, `jump` = a hole one block up that players jump through, stairs); the
`plan-<floor>.txt` files show each floor (letters = rooms, `#` wall, space = opening).
```js
// map.js: a flat site under it (r >= half its diagonal), Z_HALF if it is deep: export const Z_HALF = 96;
// structures.js
export const HOUSE = prefab("mansion", 110, siteY("manor") - 1, 6); // corner; entrance faces the road
export const PREFABS = [HOUSE];
export const BARRIERS = {
  eastDoor: HOUSE.barrier(42, 2, 6, 42, 4, 10, "iron_bars", { openFlag: "eastWing" }), // an opening of the card
  exitDoor: HOUSE.barrier(58, 2, 36, 59, 4, 37, "dark_oak_planks"),  // the outer wall: the way out
};
export const FIXTURES = [HOUSE.fixture("plate", "pantry", 46, 2, 26, "stone_pressure_plate")];
export const MARKERS = [HOUSE.marker("note0", "notes", 46, 2, 8, "soul_lantern")];
// story.js: NPCS: { lady: { name: "Призрак", pos: HOUSE.at(30, 2, 12) } }, step at: [HOUSE.x + 46, HOUSE.z + 8]
```
Copy the file into the pack: `mkdir -p addon/<id>_bp/structures/prefab && cp
tools/worldkit/prefab/lib/<name>/<name>.mcstructure addon/<id>_bp/structures/prefab/`.

Rules (lint checks them in 3D inside the building):
- A barrier goes into an **opening of the card** between two rooms, and the rooms have **no other
  way** between them (look for `jump` holes too; wall them up with a `box` in STRUCTURES).
- An arena is a room whose every opening is barred or walled (the pantry: one door + 2 holes walled).
- **The way out is short.** Where the building's part of the story ends, the last step opens an
  exit right there: a barrier in the outer wall (step `barrier`, opened by the fight's win), facing the
  road on. Walking back through the whole house is no ending (lint warns over 40 blocks).
- NPCs, plates and markers go on free floor cells (the room's `middle` spot or next to it); selftest
  fails if one stands inside furniture.
- Traps and riddles are your mechanics, not the building's redstone (it is not reset, not tested).
Example (the pilot "Haunt"): a ghost's riddle opens the east wing, three notes tell the story and
give the key, a plate throws anyone without the key back to the hall, the key opens the pantry, the
servants' ghosts fight there, and the pantry wall opens to the road.

### M27 Switch path: a guide raises the stones ★ (engine: switchpath.js)
A field the walker may cross only on certain blocks ("black stones"); the guide raises and lowers
them with levers. The guide must raise the stones ahead and never drop the one under the walker,
and only `maxOn` groups (default 2) may be up at once: a third lever drops every stone. So the
guide's rhythm is "lower the one behind, then raise the one ahead". Solo: the stones rise in turn by
themselves (groups k and k+1 for `period` ticks) and the walker keeps time. A fall (standing in the
field lower than the stones) sends the walker back to start; the last stone sets the flag and raises
all stones for the others. The look is yours: black stones over a featherbed, hummocks in a bog,
ice floes over a river, stepping stones in a dark cellar.
```js
// structures.js: stones in walking order, groups cycling 0,1,2 (a group = one lever)
import { switchStones } from "./build.js";
export const STONES = [[46, -50, 13, 0], [45, -50, 14, 1], [45, -50, 15, 2], [46, -50, 16, 0], [47, -50, 17, 1], [47, -50, 18, 2], [46, -50, 19, 0]];
export const BARRIERS = { ...switchStones("bed", STONES, "minecraft:black_concrete") };   // bed0, bed1, bed2
export const FIXTURES = [0, 1, 2].map((k) => fixture(`bedLever${k}`, "bedLevers", 43, 9 + k, "minecraft:lever", { lever_direction: "up_north_south" }));
// mechanics.js
import { switchPath } from "./switchpath.js";
const bed = switchPath({ flag: "bed", id: "bed", stones: STONES, levers: "bedLevers",
  start: { x: 46, y: -50, z: 11 }, field: { x0: 43, x1: 49, z0: 13, z1: 19 },
  say: { fall: ["§cПерина!", "§7Уснул - назад к двери"], done: ["§aПерина пройдена!", ""] } });
TICKS.push(bed.tick);
HANDLERS.bedLevers = bed.tick;
```
Make it readable: the guide stands where they see the field (a doorway, a balcony); the floor of the
field is what a fall means (feathers: you fall asleep; water: you get wet), so children see why the
stones matter; the story says the rule ("my stones hold only two rows at a time").

### M28 Arrow switch: a shot swaps the walls ★
A `minecraft:target` on a post switches two walls (barriers): each hit opens one and closes the other. The way to the goal
needs both walls passed in turn, so somebody must shoot at the right moment: co-op is natural (one shoots, one walks), and
solo works (shoot, walk through, shoot again from inside: put the target where it is seen from both sides, 8+ blocks away).
The step ends when a player reaches the goal spot behind the walls.
```js
// structures.js
export const SW_END = [44, -20];   // the goal spot behind the second wall
FIXTURES: fixture("sw", "sw", 30, -20, "minecraft:target", undefined, 2)   // on a 2-high post
BARRIERS: swA: barrier(34, y, -14, 36, y + 2, -14, "minecraft:spruce_planks", { closed: true }),    // closed at start
          swB: barrier(38, y, -18, 40, y + 2, -18, "minecraft:spruce_planks", { closed: false }),   // open at start
// mechanics.js
import { setBarrier } from "./gen.js";
import { SW_END } from "./structures.js";
HANDLERS.sw = (block, player, f) => {
  if (hasFlag("strela") || step()?.flag !== "strela") return;
  const m = mem(); m.sw = !m.sw;
  setBarrier("swA", !m.sw); setBarrier("swB", !!m.sw);
  // an arrow stuck in a target blocks the next hit: remove it
  try { for (const e of ow().getEntities({ type: "minecraft:arrow", location: { x: f.x + 0.5, y: f.y + 0.5, z: f.z + 0.5 }, maxDistance: 3 })) e.remove(); } catch {}
  for (const p of everyone()) sound(p, "random.door_open", m.sw ? 1.2 : 0.8);
  setFlagProgress("strela", m.sw ? "стена 1 открыта" : "стена 2 открыта");
};
const near = (x, z) => Math.min(...everyone().map((p) => Math.hypot(p.location.x - (x + 0.5), p.location.z - (z + 0.5))));
TICKS.push(() => { if (!hasFlag("strela") && step()?.flag === "strela" && everyone().length && near(SW_END[0], SW_END[1]) <= 3) setFlag("strela"); });
```
The walls must really close the way (a ring or a corridor, 3 high): lint walks around barriers. Playthrough:
`tpto` 8+ blocks from the target; `arrow x y z` (the target block); walk past the open wall; `arrow` again; `tpto` the goal spot.

### M29 Hot and cold (Горячо-холодно) ★
A treasure hidden with **no sign**: the progress line under the step says how near the nearest player is
(Холодно → Прохладно → Тепло → Очень тепло → Горячо!). Standing on the spot for 2 seconds digs it up: a chest appears.
Fun for children (everybody runs around shouting "теплее!"), and co-op by itself: players spread out and call to each other.
Hide the spot **off the road**, 15–30 blocks from where the step's mark points, behind something (a bush, a stone, a tree).
```js
// structures.js: the spot, and the chest that appears there (starts hidden)
import { ground } from "./geo.js";
export const KLAD = [56, 16];
export const BARRIERS = { kladChest: barrier(KLAD[0], ground(KLAD[0], KLAD[1]), KLAD[1], KLAD[0], ground(KLAD[0], KLAD[1]), KLAD[1], "minecraft:chest", { closed: false }) };
// story.js: { type: "flag", flag: "klad", mechanic: "M29", at: [48, 12], short: "Найдите клад: горячо-холодно", text: "..." }
// mechanics.js:
import { setBarrier } from "./gen.js";
import { KLAD } from "./structures.js";
const near = (x, z) => Math.min(...everyone().map((p) => Math.hypot(p.location.x - (x + 0.5), p.location.z - (z + 0.5))));
function kladTick() {
  if (hasFlag("klad") || step()?.flag !== "klad" || !everyone().length) return;
  const d = near(KLAD[0], KLAD[1]);
  setFlagProgress("klad", d <= 2 ? "§c§lГорячо!" : d <= 6 ? "§6Очень тепло" : d <= 12 ? "§eТепло" : d <= 24 ? "§bПрохладно" : "§9Холодно");
  const m = mem();
  m.kladHere = d <= 2 ? (m.kladHere ?? 0) + 1 : 0;
  if (m.kladHere >= 2 && setBarrier("kladChest", true)) {
    for (const p of everyone()) { sound(p, "random.levelup"); title(p, "§6Клад!", "§7Сундук нашёлся под ногами", 50); }
    setFlag("klad");
  }
}
TICKS.push(kladTick);
```
Playthrough: `tpto <x> <y> <z>` onto the spot (y = ground), then `expect <next step>`.

### M30 The trail (Звериный след) ★
A trail of 5–8 marks (carpet, snow layer, flowers) leads from the road to a hidden place (a lair, a nest, a lost
kitten). **Only the next mark is visible**: reaching it (within 2–3 blocks) shows the one after, with a rising note.
Lead the trail around something (a pond, a thicket), 4–7 blocks between marks; the last one ends the step.
```js
// structures.js: every mark is a barrier that starts hidden (a reset hides them again)
export const TRAIL = [[28, 9], [31, 14], [35, 19], [40, 22], [45, 24], [50, 23]];
export const BARRIERS = { ...Object.fromEntries(TRAIL.map(([x, z], i) => [`trail${i}`, barrier(x, ground(x, z), z, x, ground(x, z), z, "minecraft:brown_carpet", { closed: false })])) };
// mechanics.js:
import { TRAIL } from "./structures.js";
function trailTick() {
  if (hasFlag("sled") || step()?.flag !== "sled") return;
  const m = mem(); const i = m.trail ?? 0;
  if ((m.trailShown ?? -1) < i && setBarrier(`trail${i}`, true)) m.trailShown = i;   // false while nobody is near: tried again next second
  setFlagProgress("sled", `${i}/${TRAIL.length}`);
  if (near(TRAIL[i][0], TRAIL[i][1]) > 2.5) return;
  for (const p of everyone()) sound(p, "note.pling", 0.8 + 0.1 * i);
  if (i + 1 >= TRAIL.length) { tellAll("§aСлед привёл к лежбищу!"); setFlag("sled"); } else m.trail = i + 1;
}
TICKS.push(trailTick);
```
Playthrough: `tpto` onto every mark in order (they appear one by one), then `expect <next step>`.

## Combining mechanics into strong steps (examples)

- **Vault heist:** M16 split paths → M2 two keys → M10 water race out.
- **Dragon's lair:** M12 sneak past the sleeping dragon → M1 key from its hoard → the dragon wakes
  → M4 boss whose weak phase starts only while players M3 hold two altars.
- **Lighthouse in a storm:** M14 lantern carrier up the cliff path → M17 sound sequence to restart
  the lamp → M19 the sea calms and ships appear.
- **Broken bridge:** M9 builder places planks while M8 an archer shoots phantoms → M19 the
  village on the other side lights up.
