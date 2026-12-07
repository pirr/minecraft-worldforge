// Generates a test custom mob for Bedrock: a many-headed "Chudo-yudo" (resource + behavior pack),
// all ours - geometry, texture (a palette of colour swatches) and a neck-sway animation.
//   node tools/worldkit/mobtest/gen-chudo.mjs [heads=6]   -> tools/worldkit/mobtest/{mobtest_rp,mobtest_bp}
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const HEADS = Number(process.argv[2] ?? 6);
const ID = "wk:chudo";
const RP = join(HERE, "mobtest_rp"), BP = join(HERE, "mobtest_bp");
const UUID = { rp: "6f1d2a4e-7c3b-4e51-9a0d-1b2c3d4e5f60", rpm: "6f1d2a4e-7c3b-4e51-9a0d-1b2c3d4e5f61", bp: "6f1d2a4e-7c3b-4e51-9a0d-1b2c3d4e5f62", bpm: "6f1d2a4e-7c3b-4e51-9a0d-1b2c3d4e5f63" };
const put = (p, data) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof data === "string" ? data : JSON.stringify(data, null, 1)); };

// ── texture: 8x8 swatches on a 64x64 sheet ──────────────────────────────────
const SW = {
  body: [44, 74, 40], belly: [120, 140, 70], scale: [30, 52, 30], head: [58, 96, 48], jaw: [90, 30, 30],
  eye: [250, 210, 40], tooth: [235, 230, 210], horn: [200, 190, 160], spike: [130, 30, 25], claw: [40, 35, 30],
};
const names = Object.keys(SW), TW = 64, TH = 64;
const swatch = (n) => { const i = names.indexOf(n); return [(i % 8) * 8, Math.floor(i / 8) * 8]; };
function png(w, h, pix) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pix(x, y).forEach((v, k) => (raw[y * (w * 4 + 1) + 1 + x * 4 + k] = v));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const tex = png(TW, TH, (x, y) => {
  const i = Math.floor(y / 8) * 8 + Math.floor(x / 8);
  if (i >= names.length) return [0, 0, 0, 0];
  const [r, g, b] = SW[names[i]];
  const n = ((x * 7 + y * 13) % 5) - 2; // a little noise so faces don't look flat
  return [r + n * 4, g + n * 4, b + n * 4, 255].map((v) => Math.max(0, Math.min(255, v)));
});

// ── geometry (1/16 block units; the front is -z) ───────────────────────────
const cube = (origin, size, col, extra = {}) => {
  const [u, v] = swatch(col), f = { uv: [u + 1, v + 1], uv_size: [6, 6] };
  return { origin, size, uv: { north: f, south: f, east: f, west: f, up: f, down: f }, ...extra };
};
const bones = [];
bones.push({ name: "root", pivot: [0, 0, 0] });
bones.push({ name: "body", parent: "root", pivot: [0, 14, 0], cubes: [
  cube([-16, 12, -18], [32, 22, 38], "body"), cube([-12, 10, -16], [24, 4, 34], "belly"),
  ...[-14, -6, 2, 10].map((z) => cube([-2, 34, z], [4, 5, 4], "spike")),
] });
for (const [n, x, z] of [["leg_fl", -12, -12], ["leg_fr", 8, -12], ["leg_bl", -12, 12], ["leg_br", 8, 12]])
  bones.push({ name: n, parent: "body", pivot: [x + 2, 14, z + 2], cubes: [cube([x, 0, z], [6, 14, 6], "scale"), cube([x - 1, 0, z - 2], [8, 2, 3], "claw")] });
let prev = "body";
for (let i = 0; i < 4; i++) { // tail
  const n = `tail${i}`, z = 20 + i * 10, s = 10 - i * 2;
  bones.push({ name: n, parent: prev, pivot: [0, 24 - i * 2, z], cubes: [cube([-s / 2, 20 - i * 2, z], [s, s, 10], i === 3 ? "spike" : "body")] });
  prev = n;
}
// necks fan out over the front: angle from -60 to +60 degrees, alternating heights
for (let i = 0; i < HEADS; i++) {
  // fan: yaw -70..+70 degrees across the front, inner necks taller and steeper
  const t = HEADS === 1 ? 0 : i / (HEADS - 1) - 0.5, yaw = t * 140, x = t * 24, L = 44 - Math.abs(t) * 16, pitch = -58 + Math.abs(t) * 36;
  bones.push({ name: `neck${i}`, parent: "body", pivot: [x, 30, -14], rotation: [pitch, -yaw, 0], cubes: [cube([x - 3, 27, -14 - L], [6, 6, L], i % 2 ? "scale" : "body")] });
  const hz = -14 - L;
  bones.push({ name: `head${i}`, parent: `neck${i}`, pivot: [x, 30, hz], rotation: [-pitch, 0, 0], cubes: [
    cube([x - 5, 26, hz - 10], [10, 8, 11], "head"), cube([x - 4, 23, hz - 9], [8, 3, 9], "jaw"),
    cube([x - 4, 30, hz - 10.1], [2, 2, 1], "eye"), cube([x + 2, 30, hz - 10.1], [2, 2, 1], "eye"),
    cube([x - 3, 25, hz - 10.2], [1, 2, 1], "tooth"), cube([x + 2, 25, hz - 10.2], [1, 2, 1], "tooth"),
    cube([x - 5, 34, hz - 3], [2, 4, 2], "horn"), cube([x + 3, 34, hz - 3], [2, 4, 2], "horn"),
  ] });
}
const geoId = `geometry.chudo${HEADS}`;
const geo = { format_version: "1.12.0", "minecraft:geometry": [{ description: { identifier: geoId, texture_width: TW, texture_height: TH, visible_bounds_width: 7, visible_bounds_height: 6, visible_bounds_offset: [0, 2.5, 0] }, bones }] };

// ── animations: the necks sway out of step, the legs walk, the tail swings ─
const anim = { format_version: "1.8.0", animations: {
  "animation.chudo.sway": { loop: true, bones: Object.fromEntries([
    ...[...Array(HEADS)].map((_, i) => [`neck${i}`, { rotation: [`math.sin(q.life_time * 110 + ${i * 57}) * 9`, `math.cos(q.life_time * 80 + ${i * 41}) * 7`, 0] }]),
    ...[...Array(HEADS)].map((_, i) => [`head${i}`, { rotation: [`math.sin(q.life_time * 160 + ${i * 33}) * 6`, 0, 0] }]),
    ...[0, 1, 2, 3].map((i) => [`tail${i}`, { rotation: [0, `math.sin(q.life_time * 90 - ${i * 30}) * ${6 + i * 3}`, 0] }]),
  ]) },
  "animation.chudo.walk": { loop: true, bones: {
    leg_fl: { rotation: ["math.cos(q.modified_distance_moved * 38) * 30 * q.modified_move_speed", 0, 0] },
    leg_br: { rotation: ["math.cos(q.modified_distance_moved * 38) * 30 * q.modified_move_speed", 0, 0] },
    leg_fr: { rotation: ["-math.cos(q.modified_distance_moved * 38) * 30 * q.modified_move_speed", 0, 0] },
    leg_bl: { rotation: ["-math.cos(q.modified_distance_moved * 38) * 30 * q.modified_move_speed", 0, 0] },
  } },
} };

// ── packs ───────────────────────────────────────────────────────────────────
rmSync(RP, { recursive: true, force: true }); rmSync(BP, { recursive: true, force: true });
const ver = [1, 0, 0], minv = [1, 21, 0];
put(join(RP, "manifest.json"), { format_version: 2, header: { name: "MobTest RP", description: "test custom mob", uuid: UUID.rp, version: ver, min_engine_version: minv }, modules: [{ type: "resources", uuid: UUID.rpm, version: ver }] });
put(join(BP, "manifest.json"), { format_version: 2, header: { name: "MobTest BP", description: "test custom mob", uuid: UUID.bp, version: ver, min_engine_version: minv }, modules: [{ type: "data", uuid: UUID.bpm, version: ver }], dependencies: [{ uuid: UUID.rp, version: ver }] });
writeFileSync((mkdirSync(join(RP, "textures/entity"), { recursive: true }), join(RP, "textures/entity/chudo.png")), tex);
put(join(RP, "models/entity/chudo.geo.json"), geo);
put(join(RP, "animations/chudo.animation.json"), anim);
put(join(RP, "entity/chudo.entity.json"), { format_version: "1.10.0", "minecraft:client_entity": { description: {
  identifier: ID, materials: { default: "entity_alphatest" }, textures: { default: "textures/entity/chudo" }, geometry: { default: geoId },
  animations: { sway: "animation.chudo.sway", walk: "animation.chudo.walk" }, scripts: { animate: ["sway", "walk"] },
  render_controllers: ["controller.render.default"], spawn_egg: { base_color: "#2c4a28", overlay_color: "#c8a020" },
} } });
put(join(RP, "texts/languages.json"), ["en_US", "ru_RU"]);
for (const l of ["en_US", "ru_RU"]) put(join(RP, `texts/${l}.lang`), `entity.${ID}.name=Чудо-юдо\nitem.spawn_egg.entity.${ID}.name=Яйцо Чуда-юда\n`);
put(join(BP, "entities/chudo.json"), { format_version: "1.20.80", "minecraft:entity": { description: { identifier: ID, is_spawnable: true, is_summonable: true }, components: {
  "minecraft:type_family": { family: ["chudo", "mob"] }, "minecraft:health": { value: 300, max: 300 },
  "minecraft:collision_box": { width: 2.6, height: 3.2 }, "minecraft:physics": {}, "minecraft:pushable": { is_pushable: false, is_pushable_by_piston: false },
  "minecraft:knockback_resistance": { value: 1 }, "minecraft:movement": { value: 0.12 }, "minecraft:navigation.walk": { can_walk: true, avoid_water: true },
  "minecraft:movement.basic": {}, "minecraft:jump.static": {}, "minecraft:nameable": {}, "minecraft:persistent": {},
  "minecraft:behavior.random_stroll": { priority: 6, speed_multiplier: 0.8 }, "minecraft:behavior.look_at_player": { priority: 5, look_distance: 16 },
  "minecraft:behavior.random_look_around": { priority: 7 },
} } });
console.log(`mobtest packs: ${HEADS} heads, ${bones.length} bones -> ${RP}, ${BP}`);
