# 06 — Blocks that change during play: gates, doors, levers, resets, repairs

**Read this when:** anything in the world must change while people play (a gate opens, a fire
lights, a bridge appears), or you must fix a world that is already built.

## The one fact behind most bugs

Only chunks near a player **tick**: tick-distance is 4 chunks, about 64 blocks. Changing a block
anywhere else throws `LocationInUnloadedChunkError`. If the code catches and ignores that error,
the change is simply lost: "the gate didn't open".
Also, `isChunkLoaded()` can return true for a chunk that does not tick yet.

So **never** change blocks "fire and forget" from a story event. Store what the blocks *should* be,
and apply it whenever it becomes possible.

## Barriers: every changing block is state, applied by the engine

Declare each group of changing blocks in `structures.js` `BARRIERS`. The engine decides every
second what state each one should have, writes it as soon as its chunk ticks (and again after a
restart), animates openings (the blocks sink row by row), and writes the start state on reset.
You never change these blocks yourself.

```js
// barrier(x0, y0, z0, x1, y1, z1, block, opts): closed = the box is filled with block,
// open = air (or opts.openBlock). opts.closed: the start state (default true).
export const BARRIERS = {
  vault: barrier(210, -55, 28, 212, -52, 28, "minecraft:iron_bars", { openFlag: "vault" }),        // opens with setFlag("vault")
  bridge: barrier(300, -57, -1, 306, -57, 1, "minecraft:air", { openFlag: "built", openBlock: "minecraft:oak_planks" }),     // appears
  thaw: barrier(400, -58, 10, 420, -58, 30, "minecraft:packed_ice", { openFlag: "spring", openBlock: "minecraft:water" }),   // M19
  arena: barrier(206, -55, 17, 208, -51, 17, "minecraft:dark_oak_fence", { closed: false }),        // FIGHTS.x.arena.barrier
  hedge: barrier(120, -56, -40, 140, -54, -40, "minecraft:azalea_leaves", { onlyAir: true }),      // fills only air, keeps terrain
};
```

What decides the state of a barrier, in this order:
1. `openFlag: "<id>"`: closed until the flag is set (a mechanic's `setFlag`, or a talk choice's `flag`).
2. the gates `gate<i>` (made by the engine): closed until a step with `gate: i` is done.
3. an arena (`FIGHTS.<id>.arena.barrier`): closed only while that fight runs.
4. a step's `barrier: "<id>"` (05): closed until that step is done.
5. otherwise its start state (`closed`).

Rules:
0. **A door or gate closes a passage.** Put it in the gap of a ring wall (`ring` + `ringGap`),
   in the gap of a wall across the whole land (`crossWall` in a STRUCTURES function + `crossGate`
   in BARRIERS, same x, z0, z1: the wall runs from mountain to mountain and through rivers),
   between two walls, in a gorge or on a bridge — never in an open field, where players walk
   around it. lint walks around every barrier with `openFlag` (or a step's `barrier`) on the map
   and the structures, and fails when it can.
1. What a step's players press or stand on (its levers, buttons, plates) stands on the **camp
   side** of the barrier that step opens: lamps inside the tower whose door the lamps open can
   never be lit. lint fails it ("which this same step opens") from the quests stage on; a group
   belongs to the step whose `step_<id>.js` handles it, else to the step whose id, flag, a word of
   its id or a key of its plan details is the group's name (`lamps` -> `copper_lamps`).
1. A box covers the **whole** opening: from the ground at its own x and z (`siteY`, `ground`) up
   to the top of the doorway. Too low digs a pit when opened; too high leaves a gap below.
2. `onlyAir: true` for walls that may overlap terrain or trees: closing fills only air, opening
   removes only that block type.
3. Anything else a mechanic changes must also be a barrier, a fixture or a marker. A block changed
   "by hand" (`setType` in a handler) stays changed after a reset; a target turned into
   glowstone (M8) is fine because targets are fixtures and come back.

## Fixtures and markers

- **`FIXTURES`** (`fixture(...)`): buttons, targets, plates, levers, note blocks. Placed at the end
  of generation and on reset, checked by `dbg selftest`; their events go to `HANDLERS[group]` (03).
- **`MARKERS`** (`marker(...)`): a block that disappears when a player walks within 2 blocks, with
  sparkles within 8 blocks; counted for a `collect` side quest of the same `set` (05). The state
  remembers which were found (`state().got[id]`).
- Look up event fields: `node tools/worldkit/lookup.mjs api LeverActionAfterEvent`.

## Reset

`resetCampaign()` (journal "Начать заново", `dbg reset`) loads the whole map in pieces and puts
every barrier, marker and fixture back to its start, removes monsters and everything tagged
`<p>_tmp`, clears the state, and sends everyone to the first camp. Mechanic memory (`mem()`)
empties itself.

## Repairing a world that is already built (`REPAIRS` in structures.js)

The generator runs once. If you change map.js or structures.js later, a world that people already
play does not change (and it must never be rebuilt). Add a **versioned repair**:

```js
// structures.js
export const REPAIRS = [
  { v: 1, x0: 400, x1: 420, fn: () => box(404, -55, 10, 406, -53, 10, "minecraft:air") },   // the arch was too low
];
```
- The engine loads x0..x1 (plus 4), runs `fn` once, and remembers `v`; repairs run in order of
  `v`, on the next start or `reload`. A world built after the repair existed never runs it.
- Repairs must be **idempotent** and change only blocks they recognise, never a player's
  progress. Keep barrier states: don't fill a doorway a barrier owns.
- Fix the structure itself too, so a fresh world is right from the start.

## Emergency fix while someone is stuck (live server)

1. Find the player: `tools/worldkit/mc.sh querytarget <name>`. **The y it shows is eye level:
   feet = y − 1.62.**
2. Move them to safety first: `mc.sh tp <name> <x> <y> <z>`. Never fill blocks where a player
   stands.
3. Fix the blocks with `fill`/`setblock` (`lookup.mjs cmd fill`). If nobody is near the place,
   make it tick first: `mc.sh tickingarea add <x0> 0 <z0> <x1> 0 <z1> fix`, then later
   `tickingarea remove fix`.
4. Tell the player: `mc.sh 'tellraw <name> {"rawtext":[{"text":"..."}]}'`.
5. Then fix the code (generator and repair) so it cannot happen again.
