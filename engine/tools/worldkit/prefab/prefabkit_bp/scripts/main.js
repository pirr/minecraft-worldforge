// prefabkit: read a box of blocks of a generated world into the log, for tools/worldkit/prefab.
// Only for the throw-away generator server (genserver.sh). Answers go to the log as "[pfk] ...".
//   scriptevent pfk:probe <x0> <y0> <z0> <x1> <y1> <z1>   loaded? and the box of built (non-natural) blocks
//   scriptevent pfk:dump  <x0> <y0> <z0> <x1> <y1> <z1>   every block: "[pfk] K <ch> <json>", "[pfk] R <y> <z> <row>", "[pfk] END"
//   scriptevent pfk:place <id> <x> <y> <z>                 place a pack structure (e.g. prefab:mansion), report its size
import { system, world } from "@minecraft/server";

const say = (m) => console.warn(`[pfk] ${m}`);
// natural blocks: terrain and plants, never part of a building
const NATURAL = /^minecraft:(air|grass_block|dirt|coarse_dirt|podzol|mycelium|stone|granite|diorite|andesite|deepslate|tuff|gravel|sand|sandstone|red_sand|clay|water|lava|bedrock|snow_layer|snow|ice|[a-z_]*_ore|[a-z_]*leaves|[a-z_]*_log|short_grass|tall_grass|fern|large_fern|[a-z_]*flower|dandelion|poppy|[a-z_]*tulip|azure_bluet|oxeye_daisy|cornflower|allium|blue_orchid|lily_of_the_valley|[a-z_]*mushroom|[a-z_]*_mushroom_block|mushroom_stem|vine|sweet_berry_bush|[a-z_]*sapling|dirt_with_roots|moss_block|moss_carpet|pointed_dripstone|dripstone_block|seagrass|kelp|lily_pad|waterlily|bush|leaf_litter|firefly_bush|short_dry_grass|tall_dry_grass|wildflowers|cactus|dead_bush|deadbush|sugar_cane|reeds|pumpkin|melon_block|glow_lichen|hanging_roots|rooted_dirt|calcite|[a-z_]*_wood)$/;
const box = (a) => {
  const n = a.slice(0, 6).map(Number);
  return { x0: Math.min(n[0], n[3]), y0: Math.min(n[1], n[4]), z0: Math.min(n[2], n[5]), x1: Math.max(n[0], n[3]), y1: Math.max(n[1], n[4]), z1: Math.max(n[2], n[5]) };
};
function* probe(b) {
  const dim = world.getDimension("overworld");
  let unloaded = 0, built = 0;
  const bb = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity };
  for (let x = b.x0; x <= b.x1; x++) {
    for (let z = b.z0; z <= b.z1; z++)
      for (let y = b.y0; y <= b.y1; y++) {
        let blk;
        try { blk = dim.getBlock({ x, y, z }); } catch { blk = undefined; }
        if (!blk) { unloaded++; continue; }
        if (NATURAL.test(blk.typeId)) continue;
        built++;
        bb.x0 = Math.min(bb.x0, x); bb.y0 = Math.min(bb.y0, y); bb.z0 = Math.min(bb.z0, z);
        bb.x1 = Math.max(bb.x1, x); bb.y1 = Math.max(bb.y1, y); bb.z1 = Math.max(bb.z1, z);
      }
    yield;
  }
  say(`PROBE unloaded=${unloaded} built=${built} box=${built ? `${bb.x0} ${bb.y0} ${bb.z0} ${bb.x1} ${bb.y1} ${bb.z1}` : "none"}`);
}
const CHARS = [...Array(4000)].map((_, i) => String.fromCodePoint(i < 94 ? 33 + i : 0x100 + i)).filter((c) => c !== '"' && c !== "\\" && c !== " " && c !== ".");
function* dump(b) {
  const dim = world.getDimension("overworld");
  const keys = new Map();
  say(`BEGIN ${b.x0} ${b.y0} ${b.z0} ${b.x1} ${b.y1} ${b.z1}`);
  for (let y = b.y0; y <= b.y1; y++) {
    for (let z = b.z0; z <= b.z1; z++) {
      let row = "";
      for (let x = b.x0; x <= b.x1; x++) {
        let blk;
        try { blk = dim.getBlock({ x, y, z }); } catch { blk = undefined; }
        const id = blk?.typeId ?? "minecraft:air";
        if (id === "minecraft:air") { row += "."; continue; }
        const states = blk.permutation.getAllStates();
        const k = JSON.stringify({ typeId: id, properties: states });
        let ch = keys.get(k);
        if (!ch) {
          ch = CHARS[keys.size];
          keys.set(k, ch);
          say(`K ${ch} ${k}`);
        }
        row += ch;
      }
      say(`R ${y - b.y0} ${z - b.z0} ${row}`);
    }
    yield;
  }
  say(`END ${keys.size} types`);
}
system.afterEvents.scriptEventReceive.subscribe((e) => {
  const a = e.message.trim().split(/\s+/);
  if (e.id === "pfk:probe") system.runJob(probe(box(a)));
  else if (e.id === "pfk:dump") system.runJob(dump(box(a)));
  else if (e.id === "pfk:place") {
    try {
      const st = world.structureManager.get(a[0]);
      if (!st) return say(`PLACE ${a[0]}: no such structure (pack ids: ${world.structureManager.getPackStructureIds?.().join(", ")})`);
      const t0 = Date.now();
      world.structureManager.place(st, world.getDimension("overworld"), { x: +a[1], y: +a[2], z: +a[3] }, { includeEntities: false });
      say(`PLACE ${a[0]} ok, size ${st.size.x} ${st.size.y} ${st.size.z}, ${Date.now() - t0} ms`);
    } catch (err) { say(`PLACE ${a[0]} failed: ${err}`); }
  }
});
say("prefabkit loaded");
