// Adds a custom mob (our own generated model) to a world: a resource pack entity (model, texture,
// animations, name) and a behavior pack entity (health, size, how it fights). The first mob also gives the
// world its resource pack addon/<id>_rp: the behavior pack depends on it, the docker-compose service mounts
// it and makes players download it (texturepack-required), the world lists it (world_resource_packs.json).
//
//   node tools/worldkit/mob.mjs <id> <mob> --model chudo [--heads 6] [--as boss] [--health 300] [--damage 8]
//        [--speed 0.25] [--scale 1] [--name "Чудо-юдо"]
//   node tools/worldkit/mob.mjs <id> --list                  models and the world's mobs
//
//   <mob>     lowercase name; the entity id is <prefix>:<mob> - use it in FIGHTS like any mob ("cdy:chudo6")
//   --model   chudo (--heads 0..12), head, serpent (--segments 4..16)  - tools/worldkit/mobs/models.mjs
//   --as      monster (attacks players, default), boss (monster, heavier, no knockback), idle (never attacks),
//             patterned (a boss whose damage comes only from its shown moves - 07 "Boss moves"),
//             head (a weak point of a boss: floats where the moves put it, never walks or bites)
// Look at the model without the game: node tools/worldkit/mobtest/render-geo.mjs <geo.json> <png> out.png
// Consoles show these mobs (checked on PS5 and Switch, 2026-11-13).
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { MODELS } from "./mobs/models.mjs";
import { swatchTexture, cubeOf } from "./mobs/kit.mjs";
import { varsOf } from "./template.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args.splice(i, 2)[1] : d; };
const flag = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? (args.splice(i, 1), true) : false; };
const die = (m) => { console.error(m); process.exit(1); };
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const put = (p, data) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2) + "\n"); };

const list = flag("list");
const model = opt("model"), heads = opt("heads"), segments = opt("segments"), as = opt("as", "monster");
const big = as === "boss" || as === "patterned";
const health = +opt("health", big ? 300 : as === "head" ? 20 : 40), damage = +opt("damage", as === "boss" ? 8 : 4), speed = +opt("speed", as === "patterned" ? 0.12 : as === "head" ? 0 : 0.25), scale = +opt("scale", 1);
const [id, mob] = args;
const nameRu = opt("name") ?? mob;
if (!id) die("usage: node tools/worldkit/mob.mjs <id> <mob> --model chudo|serpent [...]   (see the top of the file)");
if (["expedition", "questlands", "bedrock"].includes(id)) die(`${id} is a live world - not touched`);
const BP = join(ROOT, "addon", `${id}_bp`), RP = join(ROOT, "addon", `${id}_rp`);
if (!existsSync(join(BP, "manifest.json"))) die(`no world pack ${BP}`);
const { p, name: worldName } = varsOf(BP);

if (list) {
  console.log(`models: ${Object.keys(MODELS).join(", ")}`);
  const ents = existsSync(join(BP, "entities")) ? readdirSync(join(BP, "entities")).map((f) => readJson(join(BP, "entities", f))["minecraft:entity"].description.identifier) : [];
  console.log(`${id} mobs: ${ents.join(", ") || "none"}`);
  process.exit(0);
}
if (!mob || !/^[a-z][a-z0-9_]{1,30}$/.test(mob)) die("<mob>: lowercase letters, digits, _");
if (!MODELS[model]) die(`--model: one of ${Object.keys(MODELS).join(", ")}`);
if (!["monster", "boss", "idle", "patterned", "head"].includes(as)) die("--as: monster, boss, idle, patterned or head");
const ident = `${p}:${mob}`;

// ── the resource pack (once per world) ─────────────────────────────────────
const bpMan = readJson(join(BP, "manifest.json"));
if (!existsSync(join(RP, "manifest.json"))) {
  const v = [1, 0, 0];
  put(join(RP, "manifest.json"), { format_version: 2, header: { name: `${worldName} Resources`, description: `Models and textures of ${worldName}`, uuid: randomUUID(), version: v, min_engine_version: [1, 21, 90] }, modules: [{ type: "resources", uuid: randomUUID(), version: v }] });
  put(join(RP, "texts/languages.json"), ["en_US", "ru_RU"]);
  console.log(`created ${RP}`);
}
const rpMan = readJson(join(RP, "manifest.json"));
if (!(bpMan.dependencies ?? []).some((d) => d.uuid === rpMan.header.uuid)) {
  bpMan.dependencies = [...(bpMan.dependencies ?? []), { uuid: rpMan.header.uuid, version: rpMan.header.version }];
  put(join(BP, "manifest.json"), bpMan);
  console.log("behavior pack manifest: depends on the resource pack");
}
// docker-compose: mount the resource pack and require it
const composeP = join(ROOT, "docker-compose.yml");
let compose = readFileSync(composeP, "utf8");
const bpLine = `      - ./addon/${id}_bp:/data/behavior_packs/${id}_bp:ro`;
const rpLine = `      - ./addon/${id}_rp:/data/resource_packs/${id}_rp:ro`;
if (!compose.includes(rpLine)) {
  if (!compose.includes(bpLine)) die(`docker-compose.yml has no line "${bpLine.trim()}" - is the service made by new-world.sh?`);
  compose = compose.replace(bpLine, `${bpLine}\n${rpLine}`);
  const start = compose.indexOf(`\n  ${id}:\n`), end = compose.indexOf(rpLine);
  const block = compose.slice(start, end);
  if (start < 0 || !block.includes("ENABLE_LAN_VISIBILITY")) die(`could not find the environment of service ${id}`);
  if (!block.includes("TEXTUREPACK_REQUIRED")) compose = compose.slice(0, start) + block.replace(/(\n\s+)ENABLE_LAN_VISIBILITY/, `$1TEXTUREPACK_REQUIRED: "true"$1ENABLE_LAN_VISIBILITY`) + compose.slice(end);
  writeFileSync(composeP, compose);
  const chk = spawnSync("docker", ["compose", "--profile", "*", "config", "--quiet"], { cwd: ROOT, encoding: "utf8" });
  if (chk.status !== 0) die(`docker-compose.yml no longer parses: ${chk.stderr}`);
  console.log(`docker-compose.yml: service ${id} mounts ${id}_rp and requires it`);
}
// the world's pack list (the world folder exists after new-world.sh; testserver.sh writes its own copy)
const level = join(ROOT, `data-${id}`, "worlds", worldName);
if (existsSync(level)) {
  const f = join(level, "world_resource_packs.json");
  const cur = existsSync(f) ? readJson(f) : [];
  if (!cur.some((x) => x.pack_id === rpMan.header.uuid)) {
    try { put(f, [...cur, { pack_id: rpMan.header.uuid, version: rpMan.header.version }]); console.log(`attached to the world: ${f}`); }
    catch (e) { console.log(`could not write ${f} (${e.code}): add {"pack_id": "${rpMan.header.uuid}", "version": [1,0,0]} to it`); }
  }
}

// ── the model ──────────────────────────────────────────────────────────────
const m = MODELS[model]({ heads, segments });
const tex = swatchTexture(m.colours);
const bones = m.bones(cubeOf(tex.swatch));
const [bw, bh] = m.box;
const geoId = `geometry.${p}.${mob}`;
put(join(RP, `models/entity/${mob}.geo.json`), { format_version: "1.12.0", "minecraft:geometry": [{ description: { identifier: geoId, texture_width: tex.width, texture_height: tex.height, visible_bounds_width: Math.ceil(bw * 2 + 2), visible_bounds_height: Math.ceil(bh * 2 + 1), visible_bounds_offset: [0, bh, 0] }, bones }] });
put(join(RP, `textures/entity/${mob}.png`), tex.png());
const anims = Object.fromEntries(Object.entries(m.anims).map(([n, b]) => [`animation.${p}.${mob}.${n}`, { loop: true, bones: b }]));
put(join(RP, `animations/${mob}.animation.json`), { format_version: "1.8.0", animations: anims });
put(join(RP, `entity/${mob}.entity.json`), { format_version: "1.10.0", "minecraft:client_entity": { description: {
  identifier: ident, materials: { default: "entity_alphatest" }, textures: { default: `textures/entity/${mob}` }, geometry: { default: geoId },
  animations: Object.fromEntries(Object.keys(m.anims).map((n) => [n, `animation.${p}.${mob}.${n}`])), scripts: { animate: Object.keys(m.anims) },
  render_controllers: ["controller.render.default"], spawn_egg: { base_color: "#304a28", overlay_color: "#c8a020" },
} } });
for (const l of ["en_US", "ru_RU"]) {
  const f = join(RP, `texts/${l}.lang`);
  const lines = (existsSync(f) ? readFileSync(f, "utf8") : "").split("\n").filter((x) => x && !x.startsWith(`entity.${ident}.name=`) && !x.startsWith(`item.spawn_egg.entity.${ident}.name=`));
  put(f, [...lines, `entity.${ident}.name=${nameRu}`, `item.spawn_egg.entity.${ident}.name=${nameRu}`].join("\n") + "\n");
}

// ── the behavior ───────────────────────────────────────────────────────────
const fights = as === "monster" || as === "boss";
const comps = {
  "minecraft:type_family": { family: [mob, "mob", ...(fights ? ["monster"] : [])] },
  "minecraft:health": { value: health, max: health },
  "minecraft:collision_box": { width: +(bw * scale).toFixed(2), height: +(bh * scale).toFixed(2) },
  ...(scale !== 1 ? { "minecraft:scale": { value: scale } } : {}),
  "minecraft:physics": as === "head" ? { has_gravity: false, has_collision: false } : {}, "minecraft:pushable": { is_pushable: !big && as !== "head", is_pushable_by_piston: !big && as !== "head" },
  "minecraft:movement": { value: speed }, "minecraft:navigation.walk": { can_walk: true, avoid_water: true, can_path_over_damage_blocks: false },
  "minecraft:movement.basic": {}, "minecraft:jump.static": {}, "minecraft:nameable": {}, "minecraft:can_climb": {},
  "minecraft:behavior.float": { priority: 0 },
  ...(as === "head" ? {} : { "minecraft:behavior.random_stroll": { priority: 6, speed_multiplier: 0.8 } }),
  "minecraft:behavior.look_at_player": { priority: 7, look_distance: 16 },
  "minecraft:behavior.random_look_around": { priority: 8 },
  ...(big || as === "head" ? { "minecraft:knockback_resistance": { value: 1 }, "minecraft:fire_immune": true } : {}),
  ...(fights ? {
    "minecraft:attack": { damage },
    "minecraft:follow_range": { value: as === "boss" ? 48 : 24, max: 48 },
    "minecraft:behavior.melee_attack": { priority: 2, speed_multiplier: 1.2, track_target: true },
    "minecraft:behavior.hurt_by_target": { priority: 1 },
    "minecraft:behavior.nearest_attackable_target": { priority: 2, must_see: false, reselect_targets: true, within_radius: as === "boss" ? 32 : 20, entity_types: [{ filters: { test: "is_family", subject: "other", value: "player" }, max_dist: as === "boss" ? 32 : 20 }] },
  } : {}),
};
put(join(BP, `entities/${mob}.json`), { format_version: "1.21.0", "minecraft:entity": { description: { identifier: ident, is_spawnable: true, is_summonable: true }, components: comps } });
console.log(`mob ${ident} (${model}${heads ? ` ${heads} heads` : ""}${segments ? ` ${segments} segments` : ""}, ${as}, ${health} hp, ${damage} dmg): addon/${id}_bp/entities/${mob}.json + addon/${id}_rp (model, texture, ${Object.keys(m.anims).join("/")})`);
console.log(`use it in FIGHTS: type "${ident}". Then: node tools/worldkit/lint.mjs addon/${id}_bp; tools/worldkit/testserver.sh start ${id} --fresh`);
