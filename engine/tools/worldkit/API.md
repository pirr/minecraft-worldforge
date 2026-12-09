# Engine API (generated from the template at a068ccf; do not edit)

Read this instead of the engine sources: it lists every export your four content files can import, with the
comment the engine has for it. Import from the file named in the heading, e.g.
`import { setFlag, hasFlag, mem } from "./campaign.js";`

What the engine reads from your files:
- **story.js**: `WORLD, CHAPTERS (steps: talk / reach / fight / flag), NPCS, CAMPS, FIGHTS, SIDE (collect / kill / flag), KIT, REWARDS, TALK` (docs 05, 07)
- **structures.js**: `STRUCTURES ([x0, fn] build calls), FIXTURES (fixture(...)), MARKERS (marker(...)), BARRIERS (barrier(...))` (docs 06)
- **mechanics.js**: `HANDLERS[group](block, player, fixture)`, `TICKS` (run once a second), optional `init()` (docs 03)
- **map.js**: `LANDS, SITES, ...` (docs 04)

A main step that needs N found items (sheet "find 3 logs", M7 as a MAIN step): there is no main `collect` step type -
use a `flag` step + MARKERS + a TICK that counts `state().got` (recipe: `node tools/worldkit/lookup.mjs recipe M7`).


## build.js - building helpers for structures.js (box, at, fixture, marker, barrier, camp, ring...)

- `setWriter(w)` - (gen.js / lint) where blocks go: { fill(a, b, block), set(p, block) }
- `mc(id)`
- `P(id, states)` - A block with states: P("lantern", { hanging: true }).
- `box(x0, y0, z0, x1, y1, z1, b)` - Fills a box (both corners included).
- `at(x, y, z, b)` - One block.
- `disk(cx, y, cz, r, b)` - A flat disk of radius r at height y.
- `clearAbove(cx, y, cz, r, h)` - Air in a square of half-size r from y up h blocks (clears trees and hills before building).
- `ring(cx, y, cz, r, h, b, gap)` - A round wall of radius r, h blocks high, from y up. gap: "n" | "s" | "e" | "w" leaves a 3-wide opening on that side (n = -z, s = +z, e = +x, w = -x); a barrier can close it (BARRIERS).
- `ringGap(cx, cz, r, gap)` - Where the gap of ring(cx, _, cz, r, _, _, gap) is: [x, z] of its middle block.
- `arena(cx, cz, r, opts = {})` - A fight arena in one call: a ring wall of radius r that stands on the ground at every block (h above the highest ground next to it, down to the ground or the water's bed: no hole under it on a slope, nowhere to hop over it), a 3-wide gap on side `gap` and the barrier that closes it (starts open; the fight closes it). opts: { h: 3, wall: "cobblestone", gate: "iron_bars", gap: "s", floor: y (a built floor), openFlag, ... }. Returns { build(), barrier, center, r, gap, entry }:  export const ARENA = arena(120, 4, 11, { gap: "w" });  STRUCTURES: [120, () => ARENA.build()];  BARRIERS: { arena_hall: ARENA.barrier };  story.js FIGHTS.hall: { center: [120, 4], radius: 11, arena: { barrier: "arena_hall", r: 11, entry: [114, 4] } } (ARENA.entry)
- `crossWall(x, z0, z1, wall = "cobblestone", h = 3)` - A wall across the whole land at x, from the outer mountains in the north to those in the south, h blocks above the ground or the water (it fills rivers down to their bed), with a gap at z0..z1. Call it in a STRUCTURES function; crossGate() with the same x, z0, z1 closes the gap.
- `crossGate(x, z0, z1, gate = "oak_fence_gate", opts = {})` - The gate in the gap of crossWall(x, z0, z1): a BARRIERS entry 2 blocks high on the lowest ground of the gap. Players cannot walk around it.
- `lantern(hanging = false)`
- `campfire(lit = true, soul = false)`
- `post(x, y, z, fence = "oak_fence", h = 2)` - A fence post h blocks high with a lantern on top.
- `log_(id, axis = "y")` - A log pillar: P("oak_log", { pillar_axis: "y" }). Only blocks that have pillar_axis: logs, stems, wood, quartz_pillar, purpur_pillar, basalt, bone_block, hay_block - not gold_block, bricks or quartz_block (lint fails them).
- `tent(x, y, z, wool, len = 4)` - A-frame tent along x, front open, 5 wide, `len` long, from (x, y, z).
- `camp(id, look = "meadow")` - A camp in a site (r >= 10): a campfire in the middle, three tents, benches, lantern posts. look: "meadow" | "forest" | "swamp" | "snow" | "desert" | "ash". The camp spot players respawn at is site(id, 0, 4) (story.js CAMPS).
- `cottage(cx, y, cz, door = "s", roof = "spruce_planks", wall = "oak_planks")` - A 7x7 cottage centred on (cx, cz), floor at y (use siteY). door: "n" | "s" | "e" | "w" (n = -z). roof: a planks block. Inside: 5x5, 4 high, a lantern.
- `well(x, y, z)` - A 5x5 stone well with a roof, centred on (x, z), ground at y.
- `fixture(id, group, x, z, block, states, dy = 0)` - A FIXTURES entry: a block a mechanic needs (button, plate, target, lever, note block...), on the ground at (x, z), dy blocks higher. group: the HANDLERS group in mechanics.js. states: block states.
- `keyFixtures(group, points, kind = "plate")` - The keys of M2 "two keys at once" (twokeys.js): FIXTURES `${group}0`, `${group}1`... on the ground at points [[x, z], ...]. kind "plate" (stone pressure plates) or "lever" (levers on the ground). Spread them 6-30 blocks apart, out of sight.
- `marker(id, set, x, z, block, dy = 0)` - A MARKERS entry: a block that disappears when a player walks up to it (collect side quests).
- `barrier(x0, y0, z0, x1, y1, z1, block, opts = {})` - A BARRIERS entry: a box of `block` (closed) that becomes air (open), or `openBlock` if given. opts: { closed: true | false (start state), openFlag: "flag id", onlyAir: true (only fill air, keep terrain), openBlock: "water" }
- `prefab(name, x, y, z)` - (y = siteY(site) - 1 sinks its bottom layer into the ground). Its methods take card positions: export const HOUSE = prefab("mansion", 110, siteY("manor") - 1, 8);  export const PREFABS = [HOUSE]; HOUSE.at(30, 2, 12)                                  world { x, y, z } (NPC pos, `at` of a step) HOUSE.fixture("bell", "bell", 30, 2, 12, "stone_button", { facing_direction: 1 }) HOUSE.marker("note1", "notes", 46, 2, 8, "paper")   (any block a player walks up to) HOUSE.barrier(42, 2, 6, 42, 4, 10, "iron_bars", { openFlag: "eastWing" })  (an opening of the card)
- `switchStones(id, stones, block = "minecraft:black_concrete", { maxOn = 2, down } = {})` - The stones of a switch path as BARRIERS: one barrier per group, `${id}0`, `${id}1`, ..., each with a box per stone, gone at start (closed: false). stones: [[x, y, z, group], ...] in walking order, y = the stone block (players stand on y + 1). Spread them into BARRIERS: { ...switchStones("bed", STONES) }. maxOn: how many groups may be up at once (switchPath reads it from here). down: the block a lowered stone leaves (e.g. "minecraft:black_carpet": a dark spot shows where it will rise; default air). lint proves the layout solvable and not trivial (tools/worldkit/switchcheck.mjs).

## campaign.js - story state for mechanics.js (setFlag, hasFlag, step, mem, state().got ...)

- `JOURNAL`
- `worldTitle()`
- `state()`
- `chapter()`
- `step()`
- `stepKey()`
- `choiceOf(key)` - The choice made at a talk step with choices: choiceOf("1.2") -> index of the chosen button.
- `mem()` - Memory for mechanics.js (hits so far, notes played...). It empties itself after a campaign reset.
- `onJoin(player)`
- `completeTalk(player, npc, choice = 0)` - An NPC button for the current talk step; choice = the button index for steps with choices.
- `sideOf(id)`
- `sideDef(id)`
- `sideProgress(q)`
- `sideTotal(q)`
- `acceptSide(id)`
- `onKill(typeId, loc)`
- `activeSides()`
- `hasFlag(id)` - A step { type: "flag", flag, at: [x, z] } completes when its flag is set (also if it was set earlier); a barrier with openFlag opens; a side quest { type: "flag", flag } completes.
- `setFlag(id)`
- `setFlagProgress(id, text)`
- `mainTarget(from)`
- `stepProgress()`
- `inCamp(p)`
- `isResetting()`
- `resetCampaign(by)`
- `init()`
- `debugSet(ch, st, unlocked)` - for debug.js
- `debugState()`
- re-exported: `TALK, WORLD, SIDE, KIT, REWARDS, STEP_AT`

## combat.js - fights (startFight for trigger "manual", isActive, onFightDone)

- `onFightDone(fn)` or `onFightDone("id", fn)` - Adds a listener of a won fight: fn(id, players) for every fight, or fn(players) for that fight only; every listener runs (the campaign's marks the fight and finishes its step).
- `spawnMob(spec, loc, tag = "tpl_mob")`
- `spawnGroup(specs, points, nPlayers, tag)`
- `fightState(id)`
- `isActive(id)`
- `startFight(id)`
- `stopFight(id, done = false)` - Removes the fight's monsters and opens its arena (players left or campaign reset).
- `resetAllFights()` - campaign.js only (the campaign reset).
- `markDone(id)`
- `tickFights(canStart)` - The campaign's fight loop, called every 10 ticks (campaign.js only: a second caller starts fights out of turn).
- `bossBarFor(player)` - Boss health bar text for a player standing in a boss fight, if any.
- `arenaFightIn(land)` - True while an arena fight is running in that land (no night riders then).
- `aliveCount(id)`
- `nearestEnemy(id, from)` - Where the closest monster of a running fight is, for the locator waypoint.

## util.js - players, messages, sounds (everyone, tellAll, title, sound, ow, dist2)

- `PFX` - The pack prefix: tags, dynamic properties and script events start with it (tpl_mob, tpl:dbg).
- `log(msg)`
- `sleep(ticks)`
- `rand(min, max)`
- `pick(arr)`
- `mcId(id)`
- `ow()`
- `dist2(a, b)`
- `showForm(player, form)` - Shows a form, waiting while the player is busy (chat open, NPC dialogue closing...).
- `title(player, text, sub, stay = 60)`
- `sound(player, id, pitch = 1, volume = 1)`
- `everyone()`
- `tellAll(msg)`
- `soundAll(id, pitch = 1)`
- `fill(a, b, block, opts)` - fillBlocks that clamps to the world height and splits volumes over the 32768-block limit.
- `setBlock(p, block)`
- `blockId(p)`
- `runJobAsync(gen)`
- `loadArea(name, a, b, seconds = 120)`
- `unloadArea(name)`
- `makeItem(spec, amount)`
- `inventory(p)`
- `giveItem(player, spec)` - Gives items; whatever does not fit is dropped at the player's feet.
- `equip(player, spec, slot)` - Equips armour into the right slot (or gives it if the slot is taken by something better).
- `countNamed(player, name)`
- `removeNamed(player, name, max = Infinity)`
- `getP(player)`
- `setP(player, data)`
- `bar(frac, n = 20, on = "§c", off = "§8")`

## geo.js - terrain heights and places (ground, SITES helpers)

- re-exported: `fbm, rnd`
- `G`
- `Z_HALF`
- `WALL_Z`
- `GATE_HALF`
- `LANDS`
- `SITES`
- `X_MIN`
- `X_MAX`
- `GEN_X0`
- `GEN_X1`
- `RIDGES` - Ridge i separates land i and land i+1; its gate tunnel is at |z| <= GATE_HALF.
- `RIVERS`
- `ROUTES`
- `STAIRS`
- `WALK_CHECKS`
- `landIndex(x)`
- `zoneAt(x)` - Which land a player at x counts as being in (ridges split down the middle).
- `landName(i)`
- `siteBase(id)` - Height of a site's flat area (relative to G): its `base`, or the natural height at its centre.
- `siteY(id)` - World y of the first air block at a site centre (sites are flat: the same anywhere inside r).
- `site(id, dx = 0, dz = 0)` - A spot in a site: dx/dz blocks from its centre, standing on the ground (NPCs, camps, bosses).
- `stairEnds(s)` - The two ends of a stair: { x, z0, z1 } runs along z, { z, x0, x1 } runs along x.
- `isPath(x, z)`
- `column(x, z)` - Terrain at a column: { h, kind, land, path, fluid, fluidTop, ... }. h is the height of the top solid block relative to G; kind is "land" | "ridge" | "wall" | "bridge"; fluid ("water" or "lava") fills from above h up to fluidTop. Ridge columns in a gate tunnel have tunnel: true and floor (the tunnel floor height).
- `ground(x, z)` - World y of the first air block above the ground at (x, z): where a player stands.
- `nearSite(x, z, pad = 0)` - The site (id) whose flat area plus pad contains (x, z), if any.

## gen.js - changing blocks at run time (BARRIERS, FIXTURES, MARKERS, setBarrier, setMarker)

- `GEN_VERSION`
- `BARRIERS(()` - Barriers: closed = filled with `block`, open = air (or `openBlock`). gate<i> closes ridge i.
- `FIXTURES`
- `MARKERS`
- `setBarrier(id, closed)` - Returns false if the blocks could not be changed (their chunk is not ticking: nobody is near).
- `openBarrierAnimated(id)` - Opens a barrier row by row from the top (it sinks). False if a row failed.
- `setMarker(m, present)`
- `restoreDynamic(x0 = -Infinity, x1 = Infinity)` - Puts every changing block with x0 <= x < x1 back to its starting state.
- `repairWorld()` - REPAIRS = [{ v: 1, x0, x1, fn }]: fn runs once, with x0..x1 loaded, in order of v.
- `SLICE`
- `isBuilt()`
- `genProgress()`
- `generateWorld()`
- `withWholeWorld(fn)` - Loads the whole map (in pieces) and runs fn(x0, x1) for each piece, e.g. for a reset.

## twokeys.js - M2 "two keys at once", the whole mechanic (03-mechanics.md M2)

- `twoKeys({ flag, group, kind = "plate", windowSec = 8, say })` - Returns `{ tick, press, done }`: `TICKS.push(k.tick); HANDLERS[group] = k.press;` (a step module: `export const done = k.done`). Plates: every plate held at once (players standing on them are counted). Levers: every lever pulled within windowSec of the first pull, else they drop back. Solo: one plate is enough / one player runs between the levers. Sets the flag, shows progress "1/2". Its fixtures: keyFixtures(group, points, kind) in build.js.

## hooks.js - how FIXTURES reach HANDLERS (pressFixture = what `dbg press` does)

- `pressFixture(id, player = everyone()[0])` - Like a player pressing it: the real block must be there, then the real handler runs.
- `handlerGroups()`
- `initMechanics()`
