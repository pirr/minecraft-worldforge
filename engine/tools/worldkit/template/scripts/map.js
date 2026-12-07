// CONTENT: the map of your world (docs/worldbuilding/04-terrain.md). Pure data, no game imports.
// Everything below is a SAMPLE (two small lands): replace it with your own map.
//
// The world is a row of lands along +x. Between two lands there is a ridge (6..24 blocks, usually
// 8) with a gate tunnel at z = 0; the gate opens when the story says so (story.js step `gate`).
// Players walk from x = 0 eastwards. The playable width is z = -56..56.
// Heights are relative to the flat grass level (y = -61): h = 3 means 3 blocks higher.
import { fbm } from "./noise.js";

// One land per story region (02). x1 - x0 >= 48; a land of 160 blocks takes 40 s to cross.
//   style: meadow | forest | birch | swamp | taiga | snow | desert | badlands | ash | cherry
//   any style field can be overridden here (styles.js): hills, water, top, path, trees, plants, gate...
//   height(x, z): your own height formula instead of hills, e.g. (x, z) => 4 + 9 * fbm(x / 30, z / 30, 7)
export const LANDS = [
  { id: "meadow", name: "Луг (образец)", x0: 0, x1: 112, style: "meadow" },
  { id: "wood", name: "Лес (образец)", x0: 120, x1: 232, style: "forest", gate: "iron_bars" },
];

// Flat circles where structures stand: { x, z, r } (+ base: forced height, blend: edge width).
// A camp needs r >= 10. Keep |z| + r <= 50 and the site inside its land.
export const SITES = {
  camp0: { x: 20, z: -6, r: 11 },
  farm: { x: 42, z: -26, r: 10 },
  bells: { x: 70, z: 28, r: 9 },
  camp1: { x: 136, z: -6, r: 11 },
  nest: { x: 145, z: 36, r: 7 },
  stones: { x: 192, z: -30, r: 12 },
  grove: { x: 206, z: 30, r: 14 },
};

// Roads, 3 wide: polylines of [x, z]. The main road crosses each land near z = 0; spurs lead to
// the sites (end a spur at the edge of its site). Roads into the gate tunnels are added for you.
export const ROUTES = [
  [[2, 2], [20, 4], [60, 4], [104, 0]],
  [[70, 4], [70, 19]],
  [[42, 4], [42, -16]],
  [[120, 0], [136, 4], [170, 2], [224, 0]],
  [[145, 3], [145, 29]],
  [[192, 2], [192, -18]],
  [[206, 1], [206, 16]],
];

// Stairs up to a high site: { x, z0, z1 } along z or { z, x0, x1 } along x. Heights come from
// both ends; a stair needs at least as many blocks of length as it climbs.
export const STAIRS = [];

// Rivers: { points: [[x, z], ...], half: 3 (half width), level: 1 (water surface), depth: 3,
// fluid: "water" | "lava" }. A road that crosses a river becomes a bridge by itself, and the banks
// slope 1 block per block, so swimmers can always climb out.
export const RIVERS = [{ points: [[160, -60], [164, -10], [160, 60]], half: 3, level: 2 }];

// Other walks geocheck must check: { name, points: [[x, z], ...], swim: true for water }.
export const WALK_CHECKS = [{ name: "swim across the sample river", points: [[150, 20], [175, 20]], swim: true }];

// Optional: change single columns after everything else (rare; see 04-terrain.md).
// export function shape(x, z, c) { return c; }
void fbm;
