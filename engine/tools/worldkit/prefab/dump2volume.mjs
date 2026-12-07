// Turns a prefabkit dump ("[pfk] BEGIN/K/R/END" lines) into an IBlockVolume JSON for
// `mct buildstructure`, without the terrain and trees around the building.
//   node tools/worldkit/prefab/dump2volume.mjs <dump.txt> <out.json>
// Terrain and plants (the NATURAL list) that can be reached from the edge of the box through air
// or other natural blocks are removed; what the building encloses (planters, cellars) is kept.
import { readFileSync, writeFileSync } from "node:fs";

const NATURAL = /^minecraft:(grass_block|dirt|coarse_dirt|podzol|mycelium|stone|granite|diorite|andesite|deepslate|tuff|gravel|sand|sandstone|red_sand|clay|water|lava|bedrock|snow_layer|snow|ice|[a-z_]*_ore|[a-z_]*leaves|[a-z_]*_log|short_grass|tall_grass|fern|large_fern|[a-z_]*flower|dandelion|poppy|[a-z_]*tulip|azure_bluet|oxeye_daisy|cornflower|allium|blue_orchid|lily_of_the_valley|[a-z_]*mushroom|[a-z_]*_mushroom_block|mushroom_stem|vine|sweet_berry_bush|[a-z_]*sapling|dirt_with_roots|moss_block|moss_carpet|pointed_dripstone|dripstone_block|seagrass|kelp|lily_pad|waterlily|bush|leaf_litter|firefly_bush|short_dry_grass|tall_dry_grass|wildflowers|cactus|dead_bush|deadbush|sugar_cane|reeds|pumpkin|melon_block|glow_lichen|hanging_roots|rooted_dirt|calcite|[a-z_]*_wood)$/;
const [inp, out] = process.argv.slice(2);
if (!inp || !out) { console.error("usage: node dump2volume.mjs <dump.txt> <out.json>"); process.exit(1); }
const key = {}, rows = [];
let size;
for (const line of readFileSync(inp, "utf8").split(/\r?\n/)) {
  const m = line.match(/^(BEGIN|K|R|END) ?(.*)$/);
  if (!m) continue;
  if (m[1] === "BEGIN") {
    const n = m[2].split(" ").map(Number);
    size = { x: n[3] - n[0] + 1, y: n[4] - n[1] + 1, z: n[5] - n[2] + 1 };
  } else if (m[1] === "K") {
    const i = m[2].indexOf(" ");
    key[m[2].slice(0, i)] = JSON.parse(m[2].slice(i + 1));
  } else if (m[1] === "R") {
    const [y, z, ...rest] = m[2].split(" ");
    rows.push([+y, +z, rest.join(" ")]);
  }
}
const { x: X, y: Y, z: Z } = size;
const grid = Array.from({ length: Y }, () => Array.from({ length: Z }, () => Array(X).fill(".")));
for (const [y, z, row] of rows) [...row].forEach((ch, x) => (grid[y][z][x] = ch));
const natural = (ch) => ch === "." || NATURAL.test(key[ch]?.typeId ?? "");
// flood from the box's sides and bottom (not the top: roofs are open to the sky anyway)
const seen = new Uint8Array(X * Y * Z), id = (x, y, z) => (y * Z + z) * X + x, q = [];
const push = (x, y, z) => {
  if (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z || seen[id(x, y, z)] || !natural(grid[y][z][x])) return;
  seen[id(x, y, z)] = 1;
  q.push([x, y, z]);
};
for (let y = 0; y < Y; y++)
  for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++) if (x === 0 || z === 0 || x === X - 1 || z === Z - 1 || y === 0 || y === Y - 1) push(x, y, z);
for (let h = 0; h < q.length; h++) {
  const [x, y, z] = q[h];
  push(x + 1, y, z); push(x - 1, y, z); push(x, y + 1, z); push(x, y - 1, z); push(x, y, z + 1); push(x, y, z - 1);
}
let removed = 0, kept = 0;
for (let y = 0; y < Y; y++)
  for (let z = 0; z < Z; z++)
    for (let x = 0; x < X; x++) {
      if (seen[id(x, y, z)] && grid[y][z][x] !== ".") { grid[y][z][x] = "."; removed++; }
      else if (grid[y][z][x] !== ".") kept++;
    }
// trim empty margins
let b = { x0: X, y0: Y, z0: Z, x1: -1, y1: -1, z1: -1 };
for (let y = 0; y < Y; y++)
  for (let z = 0; z < Z; z++)
    for (let x = 0; x < X; x++)
      if (grid[y][z][x] !== ".") b = { x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), z0: Math.min(b.z0, z), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y), z1: Math.max(b.z1, z) };
const layers = [];
for (let y = b.y0; y <= b.y1; y++) {
  const L = [];
  for (let z = b.z0; z <= b.z1; z++) L.push(grid[y][z].slice(b.x0, b.x1 + 1).join("").replace(/\.+$/, "").replaceAll(".", " "));
  layers.push(L);
}
const used = new Set(layers.flat().join(""));
const k2 = Object.fromEntries(Object.entries(key).filter(([ch]) => used.has(ch)));
const size2 = { x: b.x1 - b.x0 + 1, y: b.y1 - b.y0 + 1, z: b.z1 - b.z0 + 1 };
writeFileSync(out, JSON.stringify({ southWestBottom: { x: 0, y: 0, z: 0 }, size: size2, blockLayersBottomToTop: layers, key: k2 }));
console.log(`kept ${kept} blocks, removed ${removed} terrain blocks; size ${size2.x} x ${size2.y} x ${size2.z}; ${Object.keys(k2).length} block types; trimmed offset ${b.x0} ${b.y0} ${b.z0}`);
