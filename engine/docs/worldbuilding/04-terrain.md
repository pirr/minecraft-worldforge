# 04 — Terrain: map.js (the map) and structures.js (buildings)

**Read this when:** you design or change the map, buildings, roads, quest blocks.
**At the end:** `geocheck.mjs` reports no problems, `lint.mjs` reports no map or structure
problems, and the world builds on a test server without `NOT placed` lines.

## The layout

```
 z=-70 ┌──────────────── outer wall mountains (|z| > 56) ─────────────────────┐
       │ land 0     ║ridge║ land 1     ║ridge║ land 2  ...        ║ land N   │
 z=0   │ camp ─road─╫gate─╫─road─ camp ╫gate─╫─road ...           ╫─ finale  │
       │  sites     ║     ║  sites     ║     ║                    ║          │
 z=+70 └──────────────────────────────────────────────────────────────────────┘
       x=0                                                              x=last x1
```

- **Lands are strips along +x**, z from -56 to +56. One land = one story region (02).
- **Ridges** (the gap between two lands, usually 8 blocks) are higher than both lands and have a
  **gate tunnel** at z = 0. Gate i opens when a story step has `gate: i` (05). The engine builds
  the tunnel, arches, gate blocks and the roads into the tunnel.
- Walking speed is ~4.3 blocks/s: a 160-block land takes 40 s to cross. Content, not distance,
  makes a region last 10 minutes.

## map.js

Pure data (no game imports). Heights are **relative to the flat grass**: `h = 3` means y = -58.

```js
export const LANDS = [   // in order along x; x1 - x0 >= 48; ridges 6..24 wide between them
  { id: "shore", name: "Солёный берег", x0: 0, x1: 160, style: "meadow" },
  { id: "marsh", name: "Туманные топи", x0: 168, x1: 328, style: "swamp", gate: "iron_bars" },
  { id: "peaks", name: "Ледяные пики", x0: 336, x1: 496, style: "snow", hills: [8, 10, 30] },
];
export const SITES = {   // flat circles for structures: { x, z, r } (+ base: height, blend: edge)
  camp0: { x: 24, z: -6, r: 11 },          // a camp needs r >= 10
  tower: { x: 420, z: -36, r: 6, base: 22 },  // a plateau 22 high: needs STAIRS
};
export const ROUTES = [  // roads, 3 wide: [[x, z], ...]; one main road per land near z = 0, spurs to sites
  [[2, 2], [24, 4], [90, 6], [152, 0]],
  [[90, 6], [90, 20]],
];
export const STAIRS = [{ x: 420, z0: -6, z1: -30 }];   // along z (or { z, x0, x1 } along x)
export const RIVERS = [{ points: [[230, -60], [236, 0], [228, 60]], half: 3, level: 1, depth: 3 }];
export const WALK_CHECKS = [{ name: "swim across the river", points: [[220, 30], [245, 30]], swim: true }];
```

- **Styles** (`styles.js`): `meadow, forest, birch, swamp, taiga, snow, desert, badlands, ash,
  cherry`. A style sets hills, surface, roads, trees, plants and the gate block. Override any field
  in the land: `hills: [base, amplitude, scale]`, `water: 2` (lower ground fills with water),
  `top`, `sub`, `path`, `trees`, `plants`, `gate`. Your own shape: `height: (x, z) => 4 + 9 * fbm(x / 30, z / 30, 7)`
  (import `fbm` from `./noise.js`).
- **Sites** are flattened to one height (`base`, or the natural height at the centre) with a
  4-block blend ring. Keep `|z| + r <= 50` and the whole circle inside its land.
- **Roads**: end a spur at the edge of its site. The main road of each land should run from
  near `[x0 + 2, 0]` to near `[x1 - 2, 0]`.
- **Stairs** climb from the height at one end to the height at the other (a site's `base` at a
  site end). A stair must be at least as long as it climbs. Put the stair foot on a road.
- **Rivers**: water `half` blocks to each side of the line, surface at `level`, bed `depth` below.
  The banks slope 1 block per block, so swimmers can climb out anywhere. **A road that crosses a
  river becomes a bridge** (deck one above the water, railings) by itself. `fluid: "lava"` makes a
  lava river (bridges still work; no swimming!). Keep rivers away from sites.
- **WALK_CHECKS**: any other way players must walk or swim; `swim: true` across water.
- Optional `export function shape(x, z, c) { ...; return c; }` changes single columns after
  everything else (c = `{ h, kind, land, path, fluid, fluidTop }`). Rarely needed.

`geocheck.mjs` walks every road, stair, tunnel, river crossing and walk check, and fails on a step
higher than 1 block, a road under liquid, or a stretch of x that no checked walk crosses.

## structures.js

Pure data plus build helpers (no game imports). The engine builds terrain, then plants, then your
`STRUCTURES`, then places `BARRIERS`, `MARKERS` and `FIXTURES` in their start state.

```js
import { SITES, siteY, ground } from "./geo.js";
import { P, box, at, disk, ring, ringGap, clearAbove, post, camp, cottage, well, log_, fixture, marker, barrier } from "./build.js";

function tower() {
  const { x, z } = SITES.tower;
  const y = siteY("tower");                       // first air block on the site: build on it
  clearAbove(x, y, z, 6, 12);
  ring(x, y, z, 4, 8, "minecraft:stone_bricks", "n");   // a round wall with a door to the north (-z)
  at(x, y + 8, z, P("minecraft:lantern", { hanging: false }));
}
export const STRUCTURES = [
  [24, () => camp("camp0", "meadow")],            // [x where it stands, function]
  [420, tower],
];
export const FIXTURES = [fixture("bell0", "bells", 90, 22, "minecraft:stone_button", { facing_direction: 1 }, 1)]; // on a post a structure builds
export const MARKERS = [marker("shell0", "shells", 40, 30, "minecraft:sea_pickle")];
export const BARRIERS = { towerDoor: barrier(420, siteY("tower"), -40, 420, siteY("tower") + 2, -40, "minecraft:iron_bars", { openFlag: "bells" }) };
```

**Helpers** (`build.js`): `box(x0,y0,z0, x1,y1,z1, block)`, `at(x,y,z, block)`,
`disk(cx,y,cz, r, block)`, `ring(cx,y,cz, r, h, block, gap)` (round wall, gap `"n"|"s"|"e"|"w"`),
`ringGap(cx,cz,r,gap)` → `[x, z]` of that gap, `crossWall(x, z0, z1, block, h)` (a wall across the whole
land at x with a gap at z0..z1; call it in a STRUCTURES function) and `crossGate(x, z0, z1, gate, opts)`
(the BARRIERS entry that closes that gap: players cannot walk around it), `clearAbove(cx,y,cz, r, h)`, `post(x,y,z, fence)`
(fence post with a lantern), `log_(id, axis)`, `P(id, states)` (a block with states),
`camp(siteId, look)` (fire, tents, benches; look: `meadow forest swamp snow desert ash`),
`cottage(cx,y,cz, door, roof, wall)` (7x7 house, door `"n"|"s"|"e"|"w"`), `well(x,y,z)`.
Quest blocks: `fixture(id, group, x, z, block, states, dy)`, `marker(id, set, x, z, block, dy)`,
`barrier(x0,y0,z0, x1,y1,z1, block, opts)`; they put y on the ground for you (`dy` = higher).

Block ids: `minecraft:` + name. Never guess an id or a state: `node tools/worldkit/lookup.mjs
blocks <text>` and `lookup.mjs block <id>`. lint checks every id and state and suggests the right
one ("dirt_path is not a block - did you mean grass_path?").

### Rules for structures

- **A structure may only place blocks within 24 blocks of the x it is listed at** (the world is
  built in 48-block slices). Blocks outside are lost without an error. lint does a dry run of every
  structure and fails on this; the server logs `NOT placed`.
- **Build on the ground of its own spot**: `siteY(id)` inside a site, `ground(x, z)` anywhere
  else. Outside sites the ground is hilly, so prefer sites for buildings.
- Doors and corridors 2 high at least (3 is nicer); arches and tunnels 5 high; stairs instead of
  2-block steps (stairs states: `lookup.mjs block oak_stairs`); no fall deeper than 3 blocks into a
  place you can't climb out of; lanterns so nights are not pitch dark.
- Quest blocks are never placed by a structure: buttons, plates, targets, levers and note blocks
  go into `FIXTURES`; collectibles into `MARKERS`; anything that opens or changes into `BARRIERS`.
  A structure may build what they stand on (a post, a wall).
- One `camp(...)` per land, at the land's start, in a site with r >= 10 (story.js `CAMPS`).

## Do it land by land

Write one land's `LANDS` entry, sites, roads and structures → `geocheck` → `lint` → build it on the
test server (`testserver.sh start <id> --fresh`) → look at it: `dbg.sh -w 10 col <x> <z>` lists the
blocks of one column, `dbg.sh -w 120 map <x0> <x1>` prints a top-down map → next land.
**Never rebuild a world people play**: fix it with a repair (06).
