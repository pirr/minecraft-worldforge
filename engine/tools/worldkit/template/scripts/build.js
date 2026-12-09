// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Building helpers for structures.js. They are pure: blocks go through a writer that gen.js sets
// (the real world) or lint sets (an offline dry run that checks every block id and position).
//
// Blocks are written as ids ("oak_planks" or "minecraft:oak_planks") or P(id, states) for block
// states: P("oak_stairs", { weirdo_direction: 2 }). Look states up: lookup.mjs block oak_stairs
import { SITES, siteY, ground, column, G, Z_HALF } from "./geo.js";

let W = { fill() {}, set() {} };
/** (gen.js / lint) where blocks go: { fill(a, b, block), set(p, block) } */
export const setWriter = (w) => (W = w);

export const mc = (id) => (id.includes(":") ? id : "minecraft:" + id);
/** A block with states: P("lantern", { hanging: true }). */
export const P = (id, states) => ({ id: mc(id), states });

// ── Basic shapes ────────────────────────────────────────────────────────────
/** Fills a box (both corners included). */
export const box = (x0, y0, z0, x1, y1, z1, b) => W.fill({ x: x0, y: y0, z: z0 }, { x: x1, y: y1, z: z1 }, b);
/** One block. */
export const at = (x, y, z, b) => W.set({ x, y, z }, b);
/** A flat disk of radius r at height y. */
export function disk(cx, y, cz, r, b) {
  const n = Math.ceil(r);
  for (let dx = -n; dx <= n; dx++) for (let dz = -n; dz <= n; dz++) if (dx * dx + dz * dz <= r * r) at(cx + dx, y, cz + dz, b);
}
/** Air in a square of half-size r from y up h blocks (clears trees and hills before building). */
export const clearAbove = (cx, y, cz, r, h) => box(cx - r, y, cz - r, cx + r, y + h, cz + r, "minecraft:air");
/**
 * A round wall of radius r, h blocks high, from y up. gap: "n" | "s" | "e" | "w" leaves a 3-wide
 * opening on that side (n = -z, s = +z, e = +x, w = -x); a barrier can close it (BARRIERS).
 */
export function ring(cx, y, cz, r, h, b, gap) {
  const n = Math.ceil(r) + 1;
  for (let dx = -n; dx <= n; dx++)
    for (let dz = -n; dz <= n; dz++) {
      const d = Math.hypot(dx, dz);
      if (d < r - 0.5 || d >= r + 0.5) continue;
      if (gap === "n" && dz < 0 && Math.abs(dx) <= 1) continue;
      if (gap === "s" && dz > 0 && Math.abs(dx) <= 1) continue;
      if (gap === "e" && dx > 0 && Math.abs(dz) <= 1) continue;
      if (gap === "w" && dx < 0 && Math.abs(dz) <= 1) continue;
      box(cx + dx, y, cz + dz, cx + dx, y + h - 1, cz + dz, b);
    }
}
/** Where the gap of ring(cx, _, cz, r, _, _, gap) is: [x, z] of its middle block. */
export const ringGap = (cx, cz, r, gap) => ({ n: [cx, cz - r], s: [cx, cz + r], e: [cx + r, cz], w: [cx - r, cz] })[gap];
/**
 * A wall across the whole land at x, from the outer mountains in the north to those in the south, h blocks
 * above the ground or the water (it fills rivers down to their bed: nobody swims under it), with a gap at
 * z0..z1 (z0 <= z1). Call it in a STRUCTURES function; crossGate() with the same x, z0, z1 closes the gap:
 *   function buildWall() { crossWall(94, -1, 1, "cobblestone"); }
 *   export const STRUCTURES = [..., [94, buildWall]];
 *   export const BARRIERS = { gate: crossGate(94, -1, 1, "oak_fence_gate", { openFlag: "gate_open" }) };
 * Players cannot walk around that gate: there is no other way from the west side of x to the east side.
 */
export function crossWall(x, z0, z1, wall = "cobblestone", h = 3) {
  for (let z = -Z_HALF - 3; z <= Z_HALF + 3; z++) {
    if (z >= z0 && z <= z1) continue;
    const c = column(x, z);
    const top = c.fluid ? Math.max(c.h, c.fluidTop) : c.h;
    box(x, G + c.h + 1, z, x, G + top + h, z, wall);
  }
}
/**
 * A fight arena in one call: a ring wall of radius r round (cx, cz) that stands on the ground at every block (h blocks above
 * the highest ground next to it, down to the ground or the bed of the water - no hole under it on a slope, nowhere to hop
 * over it from a higher spot inside), a 3-wide gap on side `gap`, and the barrier that closes that gap (starts open: the fight
 * closes it while it runs, 07). opts: { h: 3, wall: "cobblestone", gate: "iron_bars", gap: "w" (west: players come along the
 * land from smaller x), floor: y (a built floor: the wall goes from it, or from the ground if that is lower), openFlag, ... }
 * The M4 kit - declare it once, name it in the fight (the engine adds the ring, the barrier and the fight's numbers):
 *   structures.js:  export const ARENAS = { hall: arena(120, 4, 11) };
 *   story.js:       FIGHTS.hall = { land: 0, trigger: "step", arena: "hall", waves: [...] }   (no center/radius/spawns)
 * By hand: STRUCTURES [120, () => A.build()], BARRIERS arena_hall: A.barrier, FIGHTS { center, radius, arena: { barrier, r,
 * entry: A.entry } }. A.gap is [x, z] of the gap's middle, A.entry the spot just outside it (where players come from).
 */
export function arena(cx, cz, r, opts = {}) {
  const { h = 3, wall = "cobblestone", gate = "iron_bars", gap = "w", floor, ...bopts } = opts;
  const n = Math.ceil(r) + 1, cells = [], gapCells = [];
  const inGap = (dx, dz) => (gap === "n" && dz < 0 && Math.abs(dx) <= 1) || (gap === "s" && dz > 0 && Math.abs(dx) <= 1) ||
    (gap === "e" && dx > 0 && Math.abs(dz) <= 1) || (gap === "w" && dx < 0 && Math.abs(dz) <= 1);
  for (let dx = -n; dx <= n; dx++)
    for (let dz = -n; dz <= n; dz++) {
      const d = Math.hypot(dx, dz);
      if (d < r - 0.5 || d >= r + 0.5) continue;
      (inGap(dx, dz) ? gapCells : cells).push([cx + dx, cz + dz]);
    }
  // the surface at a column: water counts as its top, a built floor as its height
  const surf = (x, z) => { const c = column(x, z); return G + (c.fluid ? Math.max(c.h, c.fluidTop) : c.h) + 1; };
  const bottom = (x, z) => { const c = column(x, z); return Math.min(G + c.h + 1, floor ?? Infinity); };
  const top = (x, z) => {
    let s = floor ?? -Infinity;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s = Math.max(s, surf(x + a, z + b));
    return s + h - 1;
  };
  const [gx, gz] = ringGap(cx, cz, r, gap);
  const xs = gapCells.map((c) => c[0]), zs = gapCells.map((c) => c[1]);
  const y0 = Math.min(...gapCells.map(([x, z]) => bottom(x, z))), y1 = Math.max(...gapCells.map(([x, z]) => top(x, z)));
  const out = { n: [0, -2], s: [0, 2], e: [2, 0], w: [-2, 0] }[gap];
  return {
    center: [cx, cz], r, gap: [gx, gz], entry: [gx + out[0], gz + out[1]],
    build() { for (const [x, z] of cells) box(x, bottom(x, z), z, x, top(x, z), z, mc(wall)); },
    barrier: barrier(Math.min(...xs), y0, Math.min(...zs), Math.max(...xs), y1, Math.max(...zs), gate, { closed: false, onlyAir: true, ...bopts }),
  };
}
/** The gate in the gap of crossWall(x, z0, z1): a BARRIERS entry 2 blocks high on the lowest ground of the gap. */
export function crossGate(x, z0, z1, gate = "oak_fence_gate", opts = {}) {
  const y = Math.min(...Array.from({ length: z1 - z0 + 1 }, (_, k) => ground(x, z0 + k)));
  return barrier(x, y, z0, x, y + 1, z1, gate, opts);
}

// ── Small things ────────────────────────────────────────────────────────────
export const lantern = (hanging = false) => P("lantern", { hanging });
export const campfire = (lit = true, soul = false) => P(soul ? "soul_campfire" : "campfire", { extinguished: !lit, "minecraft:cardinal_direction": "north" });
/** A fence post h blocks high with a lantern on top. */
export function post(x, y, z, fence = "oak_fence", h = 2) {
  box(x, y, z, x, y + h - 1, z, mc(fence));
  at(x, y + h, z, lantern());
}
/** A log pillar: P("oak_log", { pillar_axis: "y" }). Only blocks that have pillar_axis: logs, stems, wood, quartz_pillar, purpur_pillar, basalt, bone_block, hay_block - not gold_block, bricks or quartz_block (lint fails them). */
export const log_ = (id, axis = "y") => P(id, { pillar_axis: axis });

// ── Buildings ───────────────────────────────────────────────────────────────
/** A-frame tent along x, front open, 5 wide, `len` long, from (x, y, z). */
export function tent(x, y, z, wool, len = 4) {
  const w = mc(wool);
  for (let i = 0; i < len; i++) {
    at(x + i, y, z - 2, w);
    at(x + i, y, z + 2, w);
    at(x + i, y + 1, z - 1, w);
    at(x + i, y + 1, z + 1, w);
    at(x + i, y + 2, z, w);
  }
  at(x + len - 1, y, z - 1, w);
  at(x + len - 1, y, z + 1, w);
  at(x + len - 1, y + 1, z, w);
}

const CAMP_LOOK = {
  meadow: { floor: "coarse_dirt", wool: ["white_wool", "yellow_wool"], fence: "spruce_fence" },
  forest: { floor: "coarse_dirt", wool: ["green_wool", "brown_wool"], fence: "spruce_fence" },
  swamp: { floor: "spruce_planks", wool: ["green_wool", "brown_wool"], fence: "spruce_fence" },
  snow: { floor: "spruce_planks", wool: ["light_gray_wool", "white_wool"], fence: "spruce_fence" },
  desert: { floor: "smooth_sandstone", wool: ["orange_wool", "white_wool"], fence: "birch_fence" },
  ash: { floor: "polished_blackstone", wool: ["red_wool", "black_wool"], fence: "nether_brick_fence" },
};
/**
 * A camp in a site (r >= 10): a campfire in the middle, three tents, benches, lantern posts.
 * look: "meadow" | "forest" | "swamp" | "snow" | "desert" | "ash". The camp spot players respawn at
 * is site(id, 0, 4) (story.js CAMPS).
 */
export function camp(id, look = "meadow") {
  const { x, z } = SITES[id];
  const y = siteY(id);
  const L = CAMP_LOOK[look] ?? CAMP_LOOK.meadow;
  clearAbove(x, y, z, 11, 10);
  disk(x, y - 1, z, 3.5, mc(L.floor));
  disk(x, y - 1, z, 1.5, "minecraft:cobblestone");
  at(x, y, z, campfire(true));
  tent(x - 9, y, z - 6, L.wool[0]);
  tent(x + 4, y, z - 7, L.wool[1]);
  tent(x - 11, y, z + 2, L.wool[1]);
  for (const [dx, dz, ax] of [[-3, 0, "z"], [3, 0, "z"], [0, 3, "x"], [0, -3, "x"]])
    for (let k = -1; k <= 1; k++) at(x + dx + (ax === "x" ? k : 0), y, z + dz + (ax === "z" ? k : 0), log_("minecraft:spruce_log", ax));
  for (const [dx, dz] of [[8, -9], [-8, -9], [8, 7], [-6, 7]]) post(x + dx, y, z + dz, L.fence);
  at(x + 5, y, z - 3, "minecraft:barrel");
}

/**
 * A 7x7 cottage centred on (cx, cz), floor at y (use siteY). door: "n" | "s" | "e" | "w" (n = -z).
 * roof: a planks block. Inside: 5x5, 4 high, a lantern.
 */
export function cottage(cx, y, cz, door = "s", roof = "spruce_planks", wall = "oak_planks") {
  const x0 = cx - 3;
  const z0 = cz - 3;
  clearAbove(cx, y, cz, 5, 12);
  box(x0 - 1, y - 1, z0 - 1, x0 + 7, y - 1, z0 + 7, "minecraft:cobblestone");
  box(x0, y, z0, x0 + 6, y + 3, z0 + 6, mc(wall));
  box(x0 + 1, y, z0 + 1, x0 + 5, y + 3, z0 + 5, "minecraft:air");
  for (const [dx, dz] of [[0, 0], [6, 0], [0, 6], [6, 6]]) box(x0 + dx, y, z0 + dz, x0 + dx, y + 3, z0 + dz, log_("minecraft:oak_log"));
  for (const [wx, wz] of [[x0 + 3, z0], [x0 + 3, z0 + 6], [x0, z0 + 3], [x0 + 6, z0 + 3]]) at(wx, y + 1, wz, "minecraft:glass_pane");
  const d = { n: [cx, z0], s: [cx, z0 + 6], w: [x0, cz], e: [x0 + 6, cz] }[door];
  box(d[0], y, d[1], d[0], y + 1, d[1], "minecraft:air");
  for (let k = 0; k <= 4; k++) box(x0 - 1 + k, y + 4 + k, z0 - 1 + k, x0 + 7 - k, y + 4 + k, z0 + 7 - k, mc(roof));
  box(x0 + 1, y + 4, z0 + 1, x0 + 5, y + 4, z0 + 5, mc(roof));
  at(cx, y + 3, cz, lantern(true));
}

/** A 5x5 stone well with a roof, centred on (x, z), ground at y. */
export function well(x, y, z) {
  box(x - 1, y - 1, z - 1, x + 1, y - 1, z + 1, "minecraft:water");
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) if (Math.max(Math.abs(dx), Math.abs(dz)) === 2) at(x + dx, y, z + dz, "minecraft:cobblestone_wall");
  for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) box(x + dx, y + 1, z + dz, x + dx, y + 2, z + dz, "minecraft:oak_fence");
  box(x - 2, y + 3, z - 2, x + 2, y + 3, z + 2, "minecraft:oak_slab");
}

// ── Quest blocks (exported lists in structures.js) ──────────────────────────
/**
 * A FIXTURES entry: a block a mechanic needs (button, plate, target, lever, note block...), on the
 * ground at (x, z), dy blocks higher. group: the HANDLERS group in mechanics.js. states: block states.
 */
export const fixture = (id, group, x, z, block, states, dy = 0) => ({ id, group, x, y: ground(x, z) + dy, z, block: mc(block), ...(states ? { states } : {}) });
/**
 * The keys of M2 "two keys at once" (twokeys.js): FIXTURES `${group}0`, `${group}1`... on the ground at points [[x, z], ...].
 * kind "plate" (stone pressure plates) or "lever" (levers on the ground). Spread them 6-30 blocks apart, out of sight.
 */
export const keyFixtures = (group, points, kind = "plate") =>
  points.map(([x, z], k) => (kind === "lever" ? fixture(`${group}${k}`, group, x, z, "lever", { lever_direction: "up_east_west", open_bit: false }) : fixture(`${group}${k}`, group, x, z, "stone_pressure_plate")));
/** A MARKERS entry: a block that disappears when a player walks up to it (collect side quests). */
export const marker = (id, set, x, z, block, dy = 0) => ({ id, set, x, y: ground(x, z) + dy, z, block: mc(block) });
/**
 * A BARRIERS entry: a box of `block` (closed) that becomes air (open), or `openBlock` if given.
 * opts: { closed: true | false (start state), openFlag: "flag id", onlyAir: true (only fill air,
 * keep terrain), openBlock: "water" }
 */
export const barrier = (x0, y0, z0, x1, y1, z1, block, opts = {}) => ({
  boxes: [[{ x: x0, y: y0, z: z0 }, { x: x1, y: y1, z: z1 }]],
  block: mc(block),
  closed: true,
  ...opts,
  ...(opts.openBlock ? { openBlock: mc(opts.openBlock) } : {}),
});

// ── Ready-made buildings (structures.js PREFABS) ────────────────────────────
/**
 * A ready-made building from tools/worldkit/prefab/lib/<name>/ (card.txt lists its floors, rooms,
 * openings and spots as dx dy dz from its north-west-bottom corner). gen.js places it whole, before
 * your STRUCTURES, from the pack file structures/prefab/<name>.mcstructure, corner at x, y, z
 * (y = siteY(site) - 1 sinks its bottom layer into the ground). Its methods take card positions:
 *   export const HOUSE = prefab("mansion", 110, siteY("manor") - 1, 8);  export const PREFABS = [HOUSE];
 *   HOUSE.at(30, 2, 12)                                  world { x, y, z } (NPC pos, `at` of a step)
 *   HOUSE.fixture("bell", "bell", 30, 2, 12, "stone_button", { facing_direction: 1 })
 *   HOUSE.marker("note1", "notes", 46, 2, 8, "paper")   (any block a player walks up to)
 *   HOUSE.barrier(42, 2, 6, 42, 4, 10, "iron_bars", { openFlag: "eastWing" })  (an opening of the card)
 */
export const prefab = (name, x, y, z) => ({
  name, x, y, z,
  at: (dx, dy, dz) => ({ x: x + dx, y: y + dy, z: z + dz }),
  fixture: (id, group, dx, dy, dz, block, states) => ({ id, group, x: x + dx, y: y + dy, z: z + dz, block: mc(block), ...(states ? { states } : {}) }),
  marker: (id, set, dx, dy, dz, block) => ({ id, set, x: x + dx, y: y + dy, z: z + dz, block: mc(block) }),
  barrier: (dx0, dy0, dz0, dx1, dy1, dz1, block, opts) => barrier(x + dx0, y + dy0, z + dz0, x + dx1, y + dy1, z + dz1, block, opts),
});

// ── M27 switch path (switchpath.js) ─────────────────────────────────────────
/**
 * The stones of a switch path as BARRIERS: one barrier per group, `${id}0`, `${id}1`, ..., each with
 * a box per stone, gone at start (closed: false). stones: [[x, y, z, group], ...] in walking order,
 * y = the stone block (players stand on y + 1). Spread them into BARRIERS: { ...switchStones("bed", STONES) }.
 * maxOn: how many groups may be up at once (switchPath reads it from here). down: the block a
 * lowered stone leaves (e.g. "minecraft:black_carpet": a dark spot shows where it will rise; default air). lint proves the layout
 * solvable and not trivial (tools/worldkit/switchcheck.mjs).
 */
export function switchStones(id, stones, block = "minecraft:black_concrete", { maxOn = 2, down } = {}) {
  const out = {};
  for (const [x, y, z, g] of stones) {
    const k = `${id}${g}`;
    if (!out[k]) out[k] = { ...barrier(x, y, z, x, y, z, block, { closed: false, ...(down ? { openBlock: down } : {}) }), switchPath: { id, stones, maxOn } }; // lint solves it (switchcheck.mjs)
    else out[k].boxes.push([{ x, y, z }, { x, y, z }]);
  }
  return out;
}
