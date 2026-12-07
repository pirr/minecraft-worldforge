// Imports a downloaded build (shulkr.com etc.) into the prefab library: lib/<name>/ with the
// .mcstructure the engine places, the .json volume lint and card.mjs read, card.txt, plans, SOURCE.md.
//   node tools/worldkit/prefab/import.mjs <file> <name> [--url U] [--author A] [--note "..."] [--force]
// Formats: .mcstructure (Bedrock, used as is), .schem (Sponge v2/v3, WorldEdit), .litematic
// (Litematica), .nbt (vanilla structure block / Create). Java blocks become Bedrock blocks through
// the GeyserMC mappings (MIT) for Java 26.1; blocks it cannot map become air and are listed.
// Needs: network once (mappings into ~/.cache/worldkit-prefab), mct (Minecraft Creator Tools) for Java files.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from "node:fs";
import { join, dirname, extname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { readNbt } from "./nbt.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(homedir(), ".cache/worldkit-prefab");
const GEYSER = { url: "https://raw.githubusercontent.com/GeyserMC/mappings/021e45045e/blocks.nbt", file: "geyser-blocks-j26.1.nbt" };
const JAVA = { url: "https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/26.1/blocks.json", file: "java-blocks-26.1.json" };
const MCT = process.env.MCT ?? "mct";

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const flag = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? (args.splice(i, 1), true) : false; };
const url = opt("url"), author = opt("author"), note = opt("note"), force = flag("force");
const [file, name] = args;
if (!file || !name || !/^[a-z0-9_]+$/.test(name)) {
  console.error("usage: node import.mjs <file.mcstructure|.schem|.litematic|.nbt> <name: a-z 0-9 _> [--url U] [--author A] [--note T] [--force]");
  process.exit(1);
}
const OUT = join(HERE, "lib", name);
if (existsSync(OUT) && !force) { console.error(`${OUT} exists (--force to replace)`); process.exit(1); }

const fetchCached = (f) => {
  const p = join(CACHE, f.file);
  if (!existsSync(p)) {
    mkdirSync(CACHE, { recursive: true });
    execFileSync("curl", ["-fsSL", "-o", p, f.url], { stdio: "inherit" });
  }
  return readFileSync(p);
};

// ── Java block state -> Bedrock block ───────────────────────────────────────
let J2B;
function javaToBedrock() {
  if (J2B) return J2B;
  const map = readNbt(fetchCached(GEYSER), { byteBool: true }).value.bedrock_mappings;
  const blocks = new Map(JSON.parse(fetchCached(JAVA)).map((b) => [b.name, b]));
  const RENAMED = { grass: "short_grass", chain: "iron_chain" }; // old Java names in older builds
  const valuesOf = (s) => s.values ?? (s.type === "bool" ? ["true", "false"] : [...Array(s.num_values).keys()].map(String));
  const cache = new Map();
  J2B = (javaName, props = {}) => {
    const key = javaName + JSON.stringify(props);
    if (cache.has(key)) return cache.get(key);
    let id = javaName.replace(/^minecraft:/, "");
    const b = blocks.get(RENAMED[id] ?? id);
    let res;
    if (!b) res = null;
    else {
      // decode the default state, then put the file's properties over it (last property varies fastest)
      const states = b.states ?? [];
      let rest = b.defaultState - b.minStateId;
      const idx = [];
      for (let i = states.length - 1; i >= 0; i--) { idx[i] = rest % states[i].num_values; rest = Math.floor(rest / states[i].num_values); }
      states.forEach((s, i) => {
        if (props[s.name] === undefined) return;
        const k = valuesOf(s).indexOf(String(props[s.name]));
        if (k >= 0) idx[i] = k;
      });
      let sid = 0;
      states.forEach((s, i) => (sid = sid * s.num_values + idx[i]));
      const m = map[b.minStateId + sid] ?? {};
      const bed = m.bedrock_identifier ?? `minecraft:${b.name}`;
      const st = {};
      for (const [k, v] of Object.entries(m.state ?? {})) st[k] = typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : typeof v === "string" ? v : Boolean(v);
      res = { typeId: bed.includes(":") ? bed : `minecraft:${bed}`, properties: st };
    }
    cache.set(key, res);
    return res;
  };
  return J2B;
}
const parseState = (s) => {
  const m = s.match(/^([^[]+)(?:\[(.*)\])?$/);
  const props = {};
  for (const kv of (m[2] ?? "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); props[k] = v; }
  return { name: m[1].includes(":") ? m[1] : `minecraft:${m[1]}`, props };
};

// ── readers: each returns { size: {x,y,z}, at(x,y,z) -> palette index or -1 (empty), palette: [{java|bedrock}] } ──
const ext = extname(file).toLowerCase();
const raw = readFileSync(file);
let vol;
if (ext === ".mcstructure") {
  const v = readNbt(raw, { little: true, byteBool: true }).value;
  const [sx, sy, sz] = v.size;
  const blocks = v.structure.block_indices[0];
  const pal = v.structure.palette.default.block_palette.map((b) => ({ bedrock: { typeId: b.name, properties: Object.fromEntries(Object.entries(b.states ?? {}).map(([k, x]) => [k, typeof x === "bigint" ? Number(x) : x])) } }));
  vol = { size: { x: sx, y: sy, z: sz }, palette: pal, at: (x, y, z) => blocks[(x * sy + y) * sz + z] };
} else if (ext === ".schem") {
  let v = readNbt(raw).value;
  if (v.Schematic) v = v.Schematic;
  const W = v.Width, H = v.Height, Lz = v.Length;
  const palObj = v.Version >= 3 ? v.Blocks.Palette : v.Palette;
  const data = v.Version >= 3 ? v.Blocks.Data : v.BlockData;
  const pal = [];
  for (const [s, i] of Object.entries(palObj)) pal[i] = { java: parseState(s) };
  const ids = new Int32Array(W * H * Lz);
  for (let i = 0, o = 0; i < ids.length; i++) { // varints
    let val = 0, shift = 0, b;
    do { b = data[o++] & 0xff; val |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
    ids[i] = val;
  }
  vol = { size: { x: W, y: H, z: Lz }, palette: pal, at: (x, y, z) => ids[(y * Lz + z) * W + x] };
} else if (ext === ".nbt") {
  const v = readNbt(raw).value;
  const [sx, sy, sz] = v.size;
  const palList = v.palette ?? v.palettes?.[0];
  const pal = palList.map((p) => ({ java: { name: p.Name ?? p.id, props: p.Properties ?? p.properties ?? {} } }));
  const grid = new Int32Array(sx * sy * sz).fill(-1);
  for (const b of v.blocks) grid[(b.pos[0] * sy + b.pos[1]) * sz + b.pos[2]] = b.state;
  vol = { size: { x: sx, y: sy, z: sz }, palette: pal, at: (x, y, z) => grid[(x * sy + y) * sz + z] };
} else if (ext === ".litematic") {
  const v = readNbt(raw).value;
  const regs = Object.values(v.Regions).map((r) => {
    const s = { x: r.Size.x, y: r.Size.y, z: r.Size.z };
    const min = { x: r.Position.x + (s.x < 0 ? s.x + 1 : 0), y: r.Position.y + (s.y < 0 ? s.y + 1 : 0), z: r.Position.z + (s.z < 0 ? s.z + 1 : 0) };
    const size = { x: Math.abs(s.x), y: Math.abs(s.y), z: Math.abs(s.z) };
    const pal = r.BlockStatePalette.map((p) => ({ java: { name: p.Name, props: p.Properties ?? {} } }));
    const bits = BigInt(Math.max(2, 32 - Math.clz32(pal.length - 1)));
    const mask = (1n << bits) - 1n, L = r.BlockStates.map((x) => BigInt.asUintN(64, x));
    const get = (i) => {
      const so = BigInt(i) * bits, si = Number(so >> 6n), ei = Number((BigInt(i + 1) * bits - 1n) >> 6n), sb = so & 63n;
      if (si === ei) return Number((L[si] >> sb) & mask);
      return Number(((L[si] >> sb) | (L[ei] << (64n - sb))) & mask);
    };
    return { min, size, pal, get };
  });
  const lo = { x: Math.min(...regs.map((r) => r.min.x)), y: Math.min(...regs.map((r) => r.min.y)), z: Math.min(...regs.map((r) => r.min.z)) };
  const hi = { x: Math.max(...regs.map((r) => r.min.x + r.size.x)), y: Math.max(...regs.map((r) => r.min.y + r.size.y)), z: Math.max(...regs.map((r) => r.min.z + r.size.z)) };
  const size = { x: hi.x - lo.x, y: hi.y - lo.y, z: hi.z - lo.z };
  const pal = [], palKey = new Map(), grid = new Int32Array(size.x * size.y * size.z).fill(-1);
  for (const r of regs) {
    const map = r.pal.map((p) => { const k = JSON.stringify(p); if (!palKey.has(k)) { palKey.set(k, pal.length); pal.push(p); } return palKey.get(k); });
    for (let y = 0; y < r.size.y; y++)
      for (let z = 0; z < r.size.z; z++)
        for (let x = 0; x < r.size.x; x++) {
          const i = map[r.get((y * r.size.z + z) * r.size.x + x)];
          if (r.pal[r.get((y * r.size.z + z) * r.size.x + x)].java.name === "minecraft:air") continue;
          grid[((r.min.x - lo.x + x) * size.y + (r.min.y - lo.y + y)) * size.z + (r.min.z - lo.z + z)] = i;
        }
  }
  vol = { size, palette: pal, at: (x, y, z) => grid[(x * size.y + y) * size.z + z] };
} else {
  console.error(`unknown format ${ext}: want .mcstructure, .schem, .litematic or .nbt (shulkr's converter makes any of them)`);
  process.exit(1);
}

// ── palette -> Bedrock, volume -> IBlockVolume JSON ─────────────────────────
const unmapped = new Map();
const bed = vol.palette.map((p) => {
  if (!p) return null;
  if (p.bedrock) return p.bedrock;
  const r = javaToBedrock()(p.java.name, p.java.props);
  if (!r) unmapped.set(p.java.name, (unmapped.get(p.java.name) ?? 0) + 1);
  return r;
});
const AIR = /^minecraft:(air|cave_air|void_air|structure_void|jigsaw|structure_block)$/; // jigsaw/structure blocks: the generator's helpers, not the building
const CHARS = [...Array(0x2000)].map((_, i) => String.fromCodePoint(0x21 + i)).filter((c) => !/[\s"\\\x7f-\xa0­]/.test(c));
const key = {}, charOf = new Map();
const chOf = (b) => {
  const k = JSON.stringify(b);
  if (!charOf.has(k)) { const c = CHARS[charOf.size]; charOf.set(k, c); key[c] = b; }
  return charOf.get(k);
};
const { x: X, y: Y, z: Z } = vol.size;
let blocks = 0, lost = 0;
const layers = [];
for (let y = 0; y < Y; y++) {
  const L = [];
  for (let z = 0; z < Z; z++) {
    let row = "";
    for (let x = 0; x < X; x++) {
      const i = vol.at(x, y, z);
      const b = i >= 0 ? bed[i] : null;
      if (i >= 0 && !b && vol.palette[i]?.java && !AIR.test(vol.palette[i].java.name)) lost++;
      if (!b || AIR.test(b.typeId)) { row += " "; continue; }
      row += chOf(b);
      blocks++;
    }
    L.push(row.replace(/ +$/, ""));
  }
  layers.push(L);
}
mkdirSync(OUT, { recursive: true });
const jsonPath = join(OUT, `${name}.json`), mcPath = join(OUT, `${name}.mcstructure`);
writeFileSync(jsonPath, JSON.stringify({ southWestBottom: { x: 0, y: 0, z: 0 }, size: { x: X, y: Y, z: Z }, blockLayersBottomToTop: layers, key }));
console.log(`${basename(file)}: ${X} x ${Y} x ${Z}, ${blocks} blocks, ${charOf.size} block types${lost ? `, ${lost} blocks NOT mapped (air now)` : ""}`);
if (unmapped.size) console.log("not mapped to Bedrock:", [...unmapped.keys()].join(", "));

if (ext === ".mcstructure") copyFileSync(file, mcPath);
else execFileSync(MCT, ["buildstructure", `${name}.json`, `${name}.mcstructure`, "--overwrite"], { cwd: OUT, stdio: ["ignore", "ignore", "inherit"] }); // mct (docker) sees only its cwd
if (!existsSync(mcPath)) { console.error("no .mcstructure made (is mct installed? MCT=path)"); process.exit(1); }

const card = execFileSync("node", [join(HERE, "card.mjs"), jsonPath], { encoding: "utf8" });
writeFileSync(join(OUT, "card.txt"), card);
const floors = Math.max(1, (card.match(/^floors.*$/m)?.[0].match(/\d+: dy/g) ?? []).length);
for (let f = 0; f < floors; f++) writeFileSync(join(OUT, `plan-${f}.txt`), execFileSync("node", [join(HERE, "card.mjs"), jsonPath, "--plan", String(f)], { encoding: "utf8" }));
writeFileSync(join(OUT, "SOURCE.md"), `# ${name}

- File: \`${basename(file)}\` (${ext.slice(1)}), imported ${new Date().toISOString().slice(0, 10)} by tools/worldkit/prefab/import.mjs
${url ? `- From: ${url}\n` : ""}${author ? `- Author: ${author}\n` : ""}- Rights: a community build, no licence given. Used for personal, non-commercial learning only, in our
  own private worlds; not to be published or shared further.${note ? `\n- Note: ${note}` : ""}
${ext === ".mcstructure" ? "" : "- Java blocks converted to Bedrock with the GeyserMC mappings (Java 26.1)" + (unmapped.size ? `; not mapped (now air): ${[...unmapped.keys()].join(", ")}` : "") + "\n"}`);
console.log(`lib/${name}/: ${name}.mcstructure, ${name}.json, card.txt, plan-0..${floors - 1}.txt, SOURCE.md`);
console.log(card.split("\n").slice(0, 3).join("\n"));
