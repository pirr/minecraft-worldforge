// Checks a world pack without a server. Run after every change:
// (v5: + v5check.mjs - the playthrough script's expects, markers/fixtures in written cells or barrier boxes, closed onlyAir barriers without free cells)
//   node tools/worldkit/lint.mjs addon/<id>_bp
//
// 1. manifest.json: valid, UUIDs unique (also across all packs in addon/)
// 2. every script parses (node --check)
// 3. local imports exist: `import { a } from "./x.js"` needs `export ... a` in x.js,
//    and `import * as X from "./x.js"` + `X.name` needs `export ... name` in x.js
// 4. names imported from @minecraft/server and @minecraft/server-ui exist in the stable API
//    (docs/worldbuilding/reference/api, from tools/worldkit/fetch-reference.sh)
// 5. geo.js imports nothing from @minecraft (it must run in plain node)
// 6. dialogue JSON is valid and its /scriptevent ids are handled by a script
// 7. the pack is attached to its world (world_behavior_packs.json), if the world exists
// 8. the engine is untouched: every engine file equals tools/worldkit/template (prefix and name
//    filled in); only map.js, structures.js, story.js and mechanics.js are yours
// 10. custom mobs: each has a model, texture, animations and name in addon/<id>_rp, mounted and required
// 9. the content (content-check.mjs): story links, gates that open, ids of blocks, items, mobs and
//    block states, a dry run of every structure, quest blocks, no sample text left; v3.3: closed
//    arenas, parkour over water or a pit, doors in texts have barriers, riddles not answered by the text
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname, basename } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ENGINE_FILES, CONTENT_FILES, engineText } from "./template.mjs";
import { checkContent } from "./content-check.mjs";
import { isQuality } from "./quality.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const pack = process.argv[2] && resolve(process.argv[2]);
if (!pack || !existsSync(join(pack, "manifest.json"))) {
  console.error("usage: node tools/worldkit/lint.mjs addon/<id>_bp");
  process.exit(2);
}
let fails = 0;
let warns = 0;
let quals = 0;
// a QUALITY problem (quality.mjs: texts, riddle style, tuning) is reported, scored, and does not fail lint
const fail = (m) => (isQuality(m) ? (quals++, console.log(`QUALITY ${m}`)) : (fails++, console.log(`FAIL ${m}`)));
const warn = (m) => (warns++, console.log(`warn ${m}`));
const ok = (m) => console.log(`ok   ${m}`);
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

// 1. manifest
let manifest;
try {
  manifest = readJson(join(pack, "manifest.json"));
  const mine = [manifest.header?.uuid, ...(manifest.modules ?? []).map((m) => m.uuid)];
  if (mine.some((u) => !/^[0-9a-f-]{36}$/i.test(u ?? ""))) fail("manifest: header/module uuid missing or malformed");
  if (new Set(mine).size !== mine.length) fail("manifest: the same UUID is used twice");
  for (const other of readdirSync(join(ROOT, "addon"))) {
    const p = join(ROOT, "addon", other, "manifest.json");
    if (resolve(join(ROOT, "addon", other)) === pack || !existsSync(p)) continue;
    const theirs = JSON.stringify(readJson(p));
    for (const u of mine) if (u && theirs.includes(u)) fail(`manifest: UUID ${u} is also used by addon/${other} - generate new ones (uuidgen)`);
  }
  const entry = manifest.modules?.find((m) => m.type === "script")?.entry;
  if (!entry || !existsSync(join(pack, entry))) fail(`manifest: script entry ${entry} not found`);
  ok(`manifest (${manifest.header?.name})`);
} catch (e) {
  fail(`manifest.json: ${e.message}`);
}

// 2. syntax
const sdir = join(pack, "scripts");
const files = existsSync(sdir) ? readdirSync(sdir).filter((f) => f.endsWith(".js")) : [];
const src = Object.fromEntries(files.map((f) => [f, readFileSync(join(sdir, f), "utf8")]));
for (const f of files) {
  const r = spawnSync(process.execPath, ["--check", "--input-type=module"], { input: src[f], encoding: "utf8" });
  if (r.status !== 0) fail(`${f}: syntax error\n${(r.stderr || "").split("\n").slice(0, 6).join("\n")}`);
}
if (files.length) ok(`syntax of ${files.length} scripts checked`);

// 3. local imports/exports
const exportsOf = (code) => {
  const names = new Set();
  for (const m of code.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of code.matchAll(/export\s*\{([^}]*)\}/g))
    for (const part of m[1].split(",")) {
      const n = part.trim().split(/\s+as\s+/).pop();
      if (n) names.add(n);
    }
  return names;
};
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const fromTemplate = existsSync(join(sdir, "map.js")) && /export const PFX = "/.test(src["util.js"] ?? "");
for (const f of files) {
  const code = stripComments(src[f]);
  for (const m of code.matchAll(/import\s+(?:\{([^}]*)\}|\*\s+as\s+(\w+))\s+from\s+["'](\.\/[^"']+)["']/g)) {
    const target = basename(m[3]);
    if (!(target in src)) {
      fail(`${f}: imports missing file ${m[3]}`);
      continue;
    }
    const exp = exportsOf(src[target]);
    if (m[1])
      for (const part of m[1].split(",")) {
        const n = part.trim().split(/\s+as\s+/)[0];
        if (n && !exp.has(n)) fail(`${f}: imports "${n}" from ${target}, which does not export it`);
      }
    if (m[2] && !(fromTemplate && ENGINE_FILES.includes(f))) {
      // (engine files read optional content exports like M.RIVERS ?? []; they equal the template)
      const used = new Set([...code.matchAll(new RegExp(`(?<![\\w$./])${m[2]}\\.([A-Za-z_$][\\w$]*)`, "g"))].map((x) => x[1]));
      for (const n of used) if (!exp.has(n)) fail(`${f}: uses ${m[2]}.${n}, but ${target} does not export "${n}"`);
    }
  }
}
ok("local imports checked");

// a default import from a @minecraft module: the modules have no default export - the whole pack's scripts fail to load
// (2026-12-08 prompt-lang sadko: `import system from "@minecraft/server"` in mechanics.js passed lint, the test server logged
// "Could not find export 'default'" and the scoring waited out every check)
for (const f of files)
  for (const m of stripComments(src[f]).matchAll(/import\s+([A-Za-z_$][\w$]*)\s*(?:,\s*\{[^}]*\})?\s+from\s+["'](@minecraft\/[\w-]+)["']/g))
    fail(`${f}: \`import ${m[1]} from "${m[2]}"\` - ${m[2]} has no default export, the scripts will not load at all; write \`import { ${m[1]} } from "${m[2]}"\``);
// spawnParticle(id, location, molangVariables): a count in the third place throws "Native type conversion failed" on every
// call, and the handler around it stops there (2026-12-09 wordless koschei: the pots step never counted a broken pot)
for (const f of files)
  for (const m of stripComments(src[f]).matchAll(/spawnParticle\(\s*[^,()]+,\s*[^,()]+(?:\([^()]*\))?[^,()]*,\s*(\d+(?:\.\d+)?)\s*\)/g))
    fail(`${f}: \`${m[0]}\` - the third argument of spawnParticle is a MolangVariableMap, not a count: it throws "Native type conversion failed" every time and the code after it does not run. Drop it (one call = one burst), or call it in a loop for more`);
// getComponents() takes no argument: getComponents("inventory") throws "Incorrect number of arguments to function. Expected 0,
// received 1" (2026-12-09 wordless morozko: the snow trail's handler stopped on it in the playthrough; getComponent is the one)
for (const f of files)
  for (const m of stripComments(src[f]).matchAll(/\.getComponents\?*\.?\(\s*[^)\s]/g))
    fail(`${f}: \`${m[0]}...)\` - getComponents() takes no argument (it throws "Incorrect number of arguments to function. Expected 0, received 1"); for one component use getComponent("inventory")`);

// 4. Script API names
const apiDir = join(ROOT, "docs/worldbuilding/reference/api");
if (!existsSync(apiDir)) warn("no docs/worldbuilding/reference/api - run tools/worldkit/fetch-reference.sh to check API names");
else {
  const dts = {};
  for (const d of readdirSync(apiDir)) {
    const mod = d.startsWith("server-ui-") ? "@minecraft/server-ui" : d.startsWith("server-") ? "@minecraft/server" : null;
    if (!mod) continue;
    const names = new Set();
    for (const m of readFileSync(join(apiDir, d), "utf8").matchAll(/^export (?:declare )?(?:abstract )?(?:class|interface|enum|type|function|const|let) (\w+)/gm)) names.add(m[1]);
    dts[mod] = { names, file: d };
  }
  for (const f of files)
    for (const m of stripComments(src[f]).matchAll(/import\s+\{([^}]*)\}\s+from\s+["'](@minecraft\/[\w-]+)["']/g)) {
      const api = dts[m[2]];
      if (!api) continue;
      for (const part of m[1].split(",")) {
        const n = part.trim().split(/\s+as\s+/)[0];
        if (n && !api.names.has(n)) fail(`${f}: "${n}" is not in ${m[2]} (${api.file}) - beta-only or misspelt`);
      }
    }
  const want = manifest?.dependencies?.find((d) => d.module_name === "@minecraft/server")?.version;
  if (want && dts["@minecraft/server"] && !dts["@minecraft/server"].file.includes(want)) warn(`manifest wants @minecraft/server ${want}, reference has ${dts["@minecraft/server"].file}`);
  ok("Script API names checked");
}

// 5. geo.js stays pure
if (src["geo.js"] !== undefined) {
  if (/from\s+["']@minecraft\//.test(src["geo.js"])) fail("geo.js imports @minecraft/... - keep it pure math so node can run it");
  else ok("geo.js has no game imports");
}

// 6. dialogue
const ddir = join(pack, "dialogue");
if (existsSync(ddir)) {
  const all = Object.values(src).join("\n");
  for (const d of readdirSync(ddir).filter((x) => x.endsWith(".json"))) {
    try {
      const j = readJson(join(ddir, d));
      const ids = new Set();
      for (const s of j["minecraft:npc_dialogue"]?.scenes ?? [])
        for (const b of s.buttons ?? []) for (const c of b.commands ?? []) {
          const m = /scriptevent\s+(\S+)/.exec(c);
          if (m) ids.add(m[1]);
        }
      for (const id of ids) if (!all.includes(`"${id}"`)) fail(`dialogue/${d}: buttons send "${id}", but no script checks for "${id}"`);
      ok(`dialogue/${d} (${ids.size} scriptevent id(s))`);
    } catch (e) {
      fail(`dialogue/${d}: ${e.message}`);
    }
  }
}

// 8. + 9. engine and content
if (fromTemplate) {
  const p = /export const PFX = "(\w+)"/.exec(src["util.js"])[1];
  const vars = { p, name: manifest?.header?.name ?? "", id: basename(pack).replace(/_bp$/, "") };
  const changed = [];
  for (const f of ENGINE_FILES) {
    if (src[f] === undefined) changed.push(`${f} (missing)`);
    else if (src[f] !== engineText(f, vars)) {
      const a = src[f].split("\n");
      const b = engineText(f, vars).split("\n");
      let i = 0;
      while (i < a.length && a[i] === b[i]) i++;
      changed.push(`${f} (line ${i + 1})`);
    }
  }
  if (changed.length)
    fail(`engine files differ from tools/worldkit/template: ${changed.join(", ")}. Never edit the engine - put your code in mechanics.js and your data in map.js, structures.js, story.js. To restore the engine (or bring it up to date): tools/worldkit/upgrade.sh ${vars.id}`);
  else ok(`engine untouched (${ENGINE_FILES.length} files equal the template)`);
  for (const f of files) if (!ENGINE_FILES.includes(f) && !CONTENT_FILES.includes(f) && !/^(site_\w+|step_\w+|quests)\.js$/.test(f)) warn(`extra script ${f}: fine if imported from mechanics.js, but restart the server after adding a file (reload cannot see new files)`);
  // v5: keep the content-check context (dry run of structures.js) for the extra checks in v5check.mjs
  let v5ctx;
  await checkContent(pack, join(ROOT, "docs/worldbuilding/reference"), { fail, warn, ok, inspect: (c) => (v5ctx = c) });
  try { (await import("./v5check.mjs")).checkV5(pack, ROOT, v5ctx, { fail, warn, ok }); } catch (e) { warn(`v5 checks could not run: ${e.message}`); }
  try { (await import("./sheetcheck.mjs")).checkSheet(pack, ROOT, v5ctx, { fail, warn, ok }); } catch (e) { warn(`sheet checks could not run: ${e.message}`); }
}

// 8. (old packs copied from Expedition) the engine is kept. A rewritten campaign.js lost the locator marks, the
//    sidebar, camp respawns, a reset that restores blocks, and the selftest - all at once.
if (!fromTemplate && basename(pack) !== "expedition_bp" && src["campaign.js"] !== undefined) {
  const need = {
    "campaign.js": ["init", "onJoin", "catchUp", "everySecond", "finishStep", "setFlag", "setFlagProgress", "guideTo", "mainTarget",
      "stepProgress", "barrierTick", "waypointTick", "sidebarTick", "actionBarTick", "borderTick", "campTick", "mendGear",
      "restockWeapons", "ensureNpcs", "resetCampaign"],
    "gen.js": ["generateWorld", "repairWorld", "restoreDynamic", "withWholeWorld", "setBarrier", "FIXTURES"],
    "mechanics.js": ["initMechanics", "HANDLERS", "mem"],
    "debug.js": ["runDebug", "selfTest"],
    "util.js": [...exportsOf(readFileSync(join(ROOT, "addon/expedition_bp/scripts/util.js"), "utf8"))],
  };
  const has = (code, n) => new RegExp(`(function\\s*\\*?\\s*${n}\\s*\\(|(const|let|var)\\s+${n}\\s*=)`).test(code ?? "");
  const missing = [];
  for (const [f, names] of Object.entries(need)) for (const n of names) if (!has(src[f], n)) missing.push(`${f} ${n}`);
  if (src["debug.js"] && !src["debug.js"].includes('case "press"')) missing.push('debug.js case "press"');
  if (src["debug.js"] && !src["debug.js"].includes("FIXTURES")) missing.push("debug.js selftest of FIXTURES");
  if (missing.length)
    fail(`engine parts missing: ${missing.join(", ")}. Keep the engine and change only content; remove only the *calls* of features you don't use (README rule 1, 05-story-data.md)`);
  else ok("engine kept (campaign, gen driver, mechanics hooks, debug, util)");
}

// 10. the resource pack: every custom mob (entities/*.json, tools/worldkit/mob.mjs) has a model,
//     texture, animations and a name in addon/<id>_rp
const RPACK = pack.replace(/_bp$/, "_rp");
const hasRp = existsSync(join(RPACK, "manifest.json"));
{
  const ls = (d, ext) => (existsSync(join(RPACK, d)) ? readdirSync(join(RPACK, d)).filter((f) => f.endsWith(ext)) : []);
  const edir = join(pack, "entities");
  const custom = [];
  for (const f of existsSync(edir) ? readdirSync(edir).filter((f) => f.endsWith(".json")) : [])
    try { const idn = readJson(join(edir, f))["minecraft:entity"].description.identifier; if (!idn.startsWith("minecraft:")) custom.push(idn); }
    catch (e) { fail(`entities/${f}: ${e.message}`); }
  if (custom.length && !hasRp) fail(`custom mobs (${custom.join(", ")}) but no resource pack ${basename(RPACK)}: players would see nothing - add mobs with tools/worldkit/mob.mjs`);
  else if (hasRp) {
    const bad = [];
    try {
      const rman = readJson(join(RPACK, "manifest.json"));
      if (!(manifest?.dependencies ?? []).some((d) => d.uuid === rman.header?.uuid)) bad.push("manifest.json does not depend on the resource pack");
      const clients = new Map(), geos = new Set(), anims = new Set();
      for (const f of ls("entity", ".json")) { const d = readJson(join(RPACK, "entity", f))["minecraft:client_entity"].description; clients.set(d.identifier, d); }
      for (const f of ls("models/entity", ".json")) for (const g of readJson(join(RPACK, "models/entity", f))["minecraft:geometry"]) geos.add(g.description.identifier);
      for (const f of ls("animations", ".json")) for (const a of Object.keys(readJson(join(RPACK, "animations", f)).animations ?? {})) anims.add(a);
      const lang = existsSync(join(RPACK, "texts/en_US.lang")) ? readFileSync(join(RPACK, "texts/en_US.lang"), "utf8") : "";
      for (const idn of custom) {
        const c = clients.get(idn);
        if (!c) { bad.push(`${idn} has no model (${basename(RPACK)}/entity/*.entity.json)`); continue; }
        for (const g of Object.values(c.geometry ?? {})) if (!geos.has(g)) bad.push(`${idn}: geometry ${g} is not in models/entity`);
        for (const t of Object.values(c.textures ?? {})) if (!existsSync(join(RPACK, `${t}.png`))) bad.push(`${idn}: texture ${t}.png is missing`);
        for (const a of Object.values(c.animations ?? {})) if (!anims.has(a) && !a.startsWith("controller.")) bad.push(`${idn}: animation ${a} is missing`);
        if (!lang.includes(`entity.${idn}.name=`)) bad.push(`${idn}: no name in texts/en_US.lang`);
      }
    } catch (e) {
      bad.push(e.message);
    }
    if (bad.length) fail(`resource pack: ${bad.join("; ")} (re-run tools/worldkit/mob.mjs for the mob)`);
    else ok(`resource pack: ${custom.length} custom mob(s) with model, texture, animations and name`);
  }
}

// 7. attached to its world?
try {
  const cfg = JSON.parse(spawnSync("docker", ["compose", "--profile", "*", "config", "--format", "json"], { cwd: ROOT, encoding: "utf8" }).stdout);
  const svc = Object.entries(cfg.services).find(([, s]) => (s.volumes ?? []).some((v) => resolve(v.source ?? "") === pack));
  if (!svc) warn("no docker-compose service mounts this pack yet (01-setup.md step 2)");
  else {
    const [name, s] = svc;
    const data = s.volumes.find((v) => v.target === "/data")?.source;
    const wbp = join(data ?? "", "worlds", s.environment?.LEVEL_NAME ?? "", "world_behavior_packs.json");
    if (!existsSync(wbp)) warn(`service "${name}": world not created yet or pack not attached (${wbp})`);
    else if (!readFileSync(wbp, "utf8").includes(manifest?.header?.uuid)) fail(`service "${name}": ${wbp} does not list this pack's uuid`);
    else ok(`attached to world of service "${name}"`);
    if (hasRp) {
      const rid = readJson(join(RPACK, "manifest.json")).header?.uuid;
      const wrp = join(dirname(wbp), "world_resource_packs.json");
      if (!(s.volumes ?? []).some((v) => resolve(v.source ?? "") === RPACK && (v.target ?? "").startsWith("/data/resource_packs/"))) fail(`service "${name}" does not mount ${basename(RPACK)} at /data/resource_packs/ (tools/worldkit/mob.mjs adds it)`);
      else if (String(s.environment?.TEXTUREPACK_REQUIRED) !== "true") fail(`service "${name}": TEXTUREPACK_REQUIRED is not "true" - consoles would play without the models`);
      else if (existsSync(dirname(wbp)) && !(existsSync(wrp) && readFileSync(wrp, "utf8").includes(rid))) fail(`service "${name}": ${wrp} does not list the resource pack`);
      else ok(`resource pack mounted and required by service "${name}"`);
    }
  }
} catch {
  warn("could not read docker compose config");
}

console.log(`\n${fails} failure(s), ${warns} warning(s), ${quals} quality issue(s)`);
process.exit(fails ? 1 : 0);
