// CONTENT: buildings and quest blocks (docs/worldbuilding/04-terrain.md, 03-mechanics.md).
// Pure data and build helpers, no game imports. Everything below is a SAMPLE: replace it.
//
// Exports the engine reads:
//   STRUCTURES  [[x, fn], ...]: fn builds one structure; it may only place blocks within 24 of x
//   BARRIERS    { id: barrier(...) }: blocks that open or close during play (doors, walls, arenas)
//   FIXTURES    [fixture(...)]: every block a mechanic needs (button, plate, target, lever, note block)
//   MARKERS     [marker(...)]: blocks players collect by walking up to them (collect side quests)
import { SITES, siteY } from "./geo.js";
import { P, box, at, disk, ring, ringGap, clearAbove, post, camp, cottage, well, log_, fixture, marker, barrier } from "./build.js";

// ── Land 0: the meadow ──────────────────────────────────────────────────────
// three bell posts in a fenced yard; the wolves fight there after the bells ring
const BELLS = [[64, 30], [70, 34], [76, 30]];
function bellYard() {
  const { x, z, r } = SITES.bells;
  const y = siteY("bells");
  clearAbove(x, y, z, r, 8);
  disk(x, y - 1, z, r - 1, "minecraft:coarse_dirt");
  ring(x, y, z, r - 1, 1, "minecraft:oak_fence", "n"); // opening towards the road (north, -z)
  for (const [bx, bz] of BELLS) {
    box(bx, y, bz, bx, y + 1, bz, log_("minecraft:spruce_log")); // the button sits on top (FIXTURES)
  }
  for (const [dx, dz] of [[-6, -4], [6, -4], [0, 7]]) post(x + dx, y, z + dz);
}

// ── Land 1: the wood ────────────────────────────────────────────────────────
const STONES = [[182, -30], [202, -30]]; // two pressure plates 20 blocks apart
function standingStones() {
  const { x, z } = SITES.stones;
  const y = siteY("stones");
  clearAbove(x, y, z, 12, 8);
  for (const [sx, sz] of STONES) {
    disk(sx, y - 1, sz, 2, "minecraft:mossy_cobblestone");
    for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) box(sx + dx, y, sz + dz, sx + dx, y + 2, sz + dz, "minecraft:mossy_stone_bricks");
  }
}
function grove() {
  const { x, z, r } = SITES.grove;
  const y = siteY("grove");
  clearAbove(x, y, z, r, 10);
  disk(x, y - 1, z, r - 2, "minecraft:podzol");
  ring(x, y, z, r - 1, 6, P("minecraft:dark_oak_leaves", { persistent_bit: true }), "n");
  for (const [dx, dz] of [[-4, 4], [4, 4], [0, 7]]) post(x + dx, y, z + dz, "minecraft:dark_oak_fence");
}
function spiderNest() {
  const { x, z } = SITES.nest;
  const y = siteY("nest");
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const px = Math.round(x + 5 * Math.cos(a));
    const pz = Math.round(z + 5 * Math.sin(a));
    at(px, y, pz, i % 2 ? "minecraft:web" : "minecraft:mossy_cobblestone");
  }
}
function farm() {
  const { x, z } = SITES.farm;
  const y = siteY("farm");
  cottage(x - 2, y, z - 2, "s", "spruce_planks");
  well(x + 5, y, z + 5);
}

export const STRUCTURES = [
  [20, () => camp("camp0", "meadow")],
  [42, farm],
  [70, bellYard],
  [136, () => camp("camp1", "forest")],
  [145, spiderNest],
  [192, standingStones],
  [206, grove],
];

// The grove's opening: closed while the spirit fight runs (story.js FIGHTS.spirit.arena).
const GAP = ringGap(SITES.grove.x, SITES.grove.z, SITES.grove.r - 1, "n");
const gy = siteY("grove");
export const BARRIERS = {
  groveArena: barrier(GAP[0] - 1, gy, GAP[1], GAP[0] + 1, gy + 4, GAP[1], "minecraft:dark_oak_fence", { closed: false }),
};

export const FIXTURES = [
  ...BELLS.map(([x, z], i) => fixture(`bell${i}`, "bells", x, z, "minecraft:stone_button", { facing_direction: 1 }, 2)),
  ...STONES.map(([x, z], i) => fixture(`stone${i}`, "stones", x, z, "minecraft:stone_pressure_plate")),
];

export const MARKERS = [
  marker("hay0", "hay", 36, -20, "minecraft:hay_block"),
  marker("hay1", "hay", 88, -34, "minecraft:hay_block"),
  marker("hay2", "hay", 96, 40, "minecraft:hay_block"),
];

// One-time fixes for a world people already play (06-changing-blocks.md):
// export const REPAIRS = [{ v: 1, x0: 60, x1: 80, fn: () => box(...) }];
