// Auto-repair between the builder and the checks (stability plan, phase 1): the lint FAIL lines whose fix is a number the
// check already knows are fixed here, by the bench, instead of by another agent attempt. Each fix is printed ("FIXED ...")
// and, with AUTOFIX_LOG=<file>, appended there as one JSON line.
//   node tools/worldkit/autofix.mjs addon/<id>_bp [--playthrough <file>] [--only npc,playthrough,walls] [--dry]
// What it fixes:
//   npc/camp spots   "story.js npc K at X Y Z: ... inside a block / it floats ...; the nearest spot it can stand on is A B C"
//                    -> fixes.js NPC_POS / CAMP_POS (repairs.js applies them in the game and in lint; story.js stays as written)
//   playthrough      "playthrough line N: `walk|stand|tpto X Y Z` - no player can stand there ...; the nearest spot players reach
//                    is A B C" (at most 3 aside, 5 up or down) and "`arrow X Y Z` - no target or pot there ...; the nearest is
//                    <id> at A B C" (at most 1 aside) -> that line of the playthrough script (default tools/<id>-playthrough.sh)
//   open gates      "structures.js barrier B: players can walk around it (from ..." for a gate 1-3 blocks thick in x (a gate on the
//                    way along the land): a crossWall at its x with the gap where the gate is -> fixes.js WALLS. Kept only when
//                    that line is gone and lint has no more failures than before (a wall that cuts off a place is taken back)
//   hanging fixtures "structures.js fixture F: <button/frame> with facing_direction D ... hangs on X Y Z, which is not solid": with
//                    D 0 (under the block above) and solid ground under it -> facing 1 (on the ground); else a stone at X Y Z to
//                    hang on -> fixes.js SUPPORTS. Kept only when lint gets better (a block that closes a way is taken back)
//   M11 stones       "story.js step C.S (...): a fall from the stepping stones costs nothing ... [pool: ...]" (a QUALITY line):
//                    a pond 2 deep under the course -> fixes.js POOLS. Kept only when that line is gone and lint has no more
//                    failures than before
// Then lint runs again (at most 3 rounds: a moved NPC can uncover the next problem).
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdtempSync, readdirSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, basename, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const pack = args[0] && resolve(args[0]);
if (!pack || !existsSync(join(pack, "manifest.json"))) { console.error("usage: node tools/worldkit/autofix.mjs addon/<id>_bp [--playthrough <file>] [--only npc,playthrough,walls] [--dry]"); process.exit(2); }
const opt = (k) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : undefined; };
const DRY = args.includes("--dry");
const ONLY = opt("--only") ? new Set(opt("--only").split(",")) : null;   // kinds: npc, playthrough, walls, supports, pools
const id = basename(pack).replace(/_bp$/, "");
const ROOT = resolve(HERE, "../..");
const PT = resolve(opt("--playthrough") ?? join(ROOT, `tools/${id}-playthrough.sh`));
const FIXES = join(pack, "scripts/fixes.js");
const LOG = process.env.AUTOFIX_LOG;

const lint = () => spawnSync(process.execPath, [join(HERE, "lint.mjs"), pack], { encoding: "utf8", env: { ...process.env, WORLDKIT_MAX_PROBLEMS: "2000" }, maxBuffer: 64 << 20 }).stdout ?? "";
const nums = (s) => s.trim().split(/\s+/).map(Number);

// fixes.js: two exported objects, each one JSON line (written only by this tool)
function readFixes() {
  const t = existsSync(FIXES) ? readFileSync(FIXES, "utf8") : "";
  const get = (k) => { const m = new RegExp(`export const ${k} = (\\{.*\\});`).exec(t); try { return m ? JSON.parse(m[1]) : {}; } catch { return {}; } };
  const walls = /export const WALLS = (\[.*\]);/.exec(t);
  let W = []; try { W = walls ? JSON.parse(walls[1]) : []; } catch {}
  const sup = /export const SUPPORTS = (\[.*\]);/.exec(t);
  let SP = []; try { SP = sup ? JSON.parse(sup[1]) : []; } catch {}
  const po = /export const POOLS = (\[.*\]);/.exec(t);
  let PO = []; try { PO = po ? JSON.parse(po[1]) : []; } catch {}
  return { NPC_POS: get("NPC_POS"), CAMP_POS: get("CAMP_POS"), WALLS: W, SUPPORTS: SP, POOLS: PO };
}
function writeFixes(f) {
  const t = existsSync(FIXES) ? readFileSync(FIXES, "utf8") : "";
  const head = t.split("\n").filter((l) => l.startsWith("//")).join("\n") || "// Repairs made by the bench (tools/worldkit/autofix.mjs), not by hand: data only, repairs.js applies them.";
  writeFileSync(FIXES, `${head}\nexport const NPC_POS = ${JSON.stringify(f.NPC_POS)};\nexport const CAMP_POS = ${JSON.stringify(f.CAMP_POS)};\nexport const WALLS = ${JSON.stringify(f.WALLS ?? [])};\nexport const SUPPORTS = ${JSON.stringify(f.SUPPORTS ?? [])};\nexport const POOLS = ${JSON.stringify(f.POOLS ?? [])};\n`);
}

const fixed = [];
const note = (kind, what, was, now) => {
  fixed.push({ kind, what, was, now });
  console.log(`FIXED ${kind} ${what}: ${was} -> ${now}`);
  if (LOG) appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), pack: id, kind, what, was, now }) + "\n");
};

function round(out) {
  let n = 0;
  const lines = out.split("\n").filter((l) => l.startsWith("FAIL "));
  // NPC and camp spots
  if (!ONLY || ONLY.has("npc")) {
    const f = readFixes(); let changed = false;
    for (const l of lines) {
      const m = /^FAIL story\.js (npc (\w+)|camp (.+?) spawn) at (-?\d+ -?\d+ -?\d+): .*; the nearest spot it can stand on is (-?\d+ -?\d+ -?\d+)/.exec(l);
      if (!m) continue;
      const was = nums(m[4]), now = nums(m[5]);
      const tab = m[2] ? f.NPC_POS : f.CAMP_POS, key = m[2] ?? m[3];
      // a repair of a repair keeps the spot story.js gives (repairs.js matches "was" against story.js)
      const orig = tab[key] && tab[key].now.join(" ") === was.join(" ") ? tab[key].was : was;
      tab[key] = { was: orig, now }; changed = true; n++;
      note(m[2] ? "npc" : "camp", key, was.join(" "), now.join(" "));
    }
    if (changed && !DRY) writeFixes(f);
  }
  // playthrough lines
  if ((!ONLY || ONLY.has("playthrough")) && existsSync(PT)) {
    const pt = readFileSync(PT, "utf8").split("\n"); let changed = false;
    for (const l of lines) {
      const m = /^FAIL playthrough line (\d+): `(walk|stand|tpto) (-?\d+) (-?\d+) (-?\d+)` - no player can stand there.*the nearest spot players reach is (-?\d+) (-?\d+) (-?\d+)/.exec(l)
        ?? /^FAIL playthrough line (\d+): `(arrow) (-?\d+) (-?\d+) (-?\d+)` - no target or pot there.*?; the nearest is \S+ at (-?\d+) (-?\d+) (-?\d+)/.exec(l);
      if (!m) continue;
      const [x, y, z, nx, ny, nz] = m.slice(3, 9).map(Number);
      const aside = Math.max(Math.abs(nx - x), Math.abs(nz - z));
      if (m[2] === "arrow" ? aside > 1 || Math.abs(ny - y) > 2 : aside > 3 || Math.abs(ny - y) > 5) continue;
      const i = +m[1] - 1;
      const re = new RegExp(`\\b${m[2]}(\\s+)${x}(\\s+)${y}(\\s+)${z}\\b`);
      if (!pt[i] || !re.test(pt[i])) continue;
      const before = pt[i].trim();
      pt[i] = pt[i].replace(re, `${m[2]}$1${nx}$2${ny}$3${nz}`); changed = true; n++;
      note("playthrough", `line ${i + 1}`, before, pt[i].trim());
    }
    if (changed && !DRY) writeFileSync(PT, pt.join("\n"));
  }
  return n;
}

// the pack's BARRIERS as the game sees them (structures.js loaded in node, like content-check)
async function barriers() {
  const tmp = mkdtempSync(join(tmpdir(), "autofix-"));
  try {
    for (const f of readdirSync(join(pack, "scripts"))) if (f.endsWith(".js")) copyFileSync(join(pack, "scripts", f), join(tmp, f));
    writeFileSync(join(tmp, "package.json"), '{"type":"module"}');
    return (await import(join(tmp, "structures.js"))).BARRIERS ?? {};
  } catch { return {}; } finally { rmSync(tmp, { recursive: true, force: true }); }
}
const failures = (o) => +((o.match(/^(\d+) failure\(s\)/m) ?? [])[1] ?? 1e9);
const aroundRe = (b) => new RegExp(`^FAIL structures\\.js barrier ${b}: players can walk around it \\(from`, "m");
// gates players walk around: a crossWall on the gate's x; returns the new lint output (or the old one when nothing is kept)
async function walls(out) {
  if ((ONLY && !ONLY.has("walls")) || DRY) return out;
  const ids = [...out.matchAll(/^FAIL structures\.js barrier (\w+): players can walk around it \(from/gm)].map((m) => m[1]);
  if (!ids.length) return out;
  const B = await barriers(), f = readFixes(), added = [];
  for (const id of new Set(ids)) {
    const b = B[id], box = b?.boxes?.[0];
    if (!box || b.boxes.length !== 1 || f.WALLS.some((w) => w.barrier === id)) continue;
    const [x0, x1] = [Math.min(box[0].x, box[1].x), Math.max(box[0].x, box[1].x)], [z0, z1] = [Math.min(box[0].z, box[1].z), Math.max(box[0].z, box[1].z)];
    if (![x0, x1, z0, z1].every(Number.isFinite) || x1 - x0 > 2 || z1 - z0 > 8) continue;
    const w = { barrier: id, boxes: b.boxes, x: Math.round((x0 + x1) / 2), z0, z1 };
    f.WALLS.push(w); added.push(w);
  }
  if (!added.length) return out;
  const keep = JSON.stringify(readFixes());
  writeFixes(f);
  let o2 = lint();
  // a wall that did not close its gate is taken back; if the rest do not make lint better, all of them
  const bad = added.filter((w) => aroundRe(w.barrier).test(o2));
  if (bad.length) { f.WALLS = f.WALLS.filter((w) => !bad.includes(w)); writeFixes(f); o2 = lint(); }
  if (failures(o2) >= failures(out)) { writeFixes(JSON.parse(keep)); return out; }
  for (const w of f.WALLS.filter((w) => added.includes(w))) note("wall", `barrier ${w.barrier}`, "players walk around it", `crossWall at x ${w.x}, gap z ${w.z0}..${w.z1}`);
  return o2;
}

// buttons and frames hanging on air: turned onto the ground under them, or a block to hang on
async function supports(out) {
  if ((ONLY && !ONLY.has("supports")) || DRY) return out;
  const ms = [...out.matchAll(/^FAIL structures\.js fixture (\w+): (\S+) with facing_direction (\d)( \(none given[^)]*\))? hangs on (-?\d+) (-?\d+) (-?\d+), which is not solid/gm)];
  if (!ms.length) return out;
  const f = readFixes(), keep = JSON.stringify(f), added = [];
  const groundUnder = (fx) => !new RegExp(`fixture ${fx}: nothing solid under it`).test(out);
  const FX = await fixtures();
  for (const m of ms) {
    const fx = FX.find((x) => x.id === m[1]); if (!fx || f.SUPPORTS.some((r) => r.fixture === m[1])) continue;
    const pos = [Math.floor(fx.x), Math.floor(fx.y), Math.floor(fx.z)], block = m[2];
    const r = +m[3] === 0 && groundUnder(m[1]) ? { fixture: m[1], pos, block, facing: 1 } : { fixture: m[1], pos, block, at: [+m[5], +m[6], +m[7]] };
    f.SUPPORTS.push(r); added.push(r);
  }
  if (!added.length) return out;
  writeFixes(f);
  const o2 = lint();
  if (failures(o2) >= failures(out)) { writeFixes(JSON.parse(keep)); return out; }
  for (const r of added) note("support", `fixture ${r.fixture}`, `${r.block} hangs on air`, r.facing !== undefined ? `facing_direction ${r.facing} (on the ground)` : `stone at ${r.at.join(" ")}`);
  return o2;
}
// M11 stones over dry ground: a pond under them (the pool data comes with the lint line)
async function pools(out) {
  if ((ONLY && !ONLY.has("pools")) || DRY) return out;
  const ms = [...out.matchAll(/^(?:FAIL|QUALITY) story\.js step (\d+\.\d+) \(.*?: a fall from the stepping stones costs nothing.*\[pool: (-?\d+) (-?\d+) (-?\d+) (-?\d+), water top y (-?\d+); keep: ([^;\]]*)(?:; rim: ([^\]]*))?\]/gm)];
  if (!ms.length) return out;
  const f = readFixes(), keep = JSON.stringify(f), added = [], story = await storyOf();
  for (const m of ms) {
    const [ci, si] = m[1].split(".").map(Number), at = story?.CHAPTERS?.[ci]?.steps?.[si]?.at;
    if (!Array.isArray(at) || f.POOLS.some((p) => p.step === m[1])) continue;
    const list = (t) => (t ?? "").split(",").map((c) => c.trim()).filter(Boolean);
    const p = { step: m[1], at: [at[0], at[1]], box: [+m[2], +m[3], +m[4], +m[5]], top: +m[6], keep: list(m[7]), rim: list(m[8]) };
    f.POOLS.push(p); added.push(p);
  }
  if (!added.length) return out;
  writeFixes(f);
  let o2 = lint();
  const still = (p) => new RegExp(`^(FAIL|QUALITY) story\\.js step ${p.step.replace(".", "\\.")} .*costs nothing`, "m").test(o2);
  const bad = added.filter(still);
  if (bad.length) { f.POOLS = f.POOLS.filter((p) => !bad.includes(p)); writeFixes(f); o2 = lint(); }
  if (bad.length === added.length || failures(o2) > failures(out)) { writeFixes(JSON.parse(keep)); return out; }
  for (const p of added.filter((p) => !bad.includes(p))) note("pool", `step ${p.step}`, "stones over dry ground", `water 2 deep in ${p.box.join(" ")}, top y ${p.top}`);
  return o2;
}
async function storyOf() {
  const tmp = mkdtempSync(join(tmpdir(), "autofix-"));
  try {
    for (const f of readdirSync(join(pack, "scripts"))) if (f.endsWith(".js")) copyFileSync(join(pack, "scripts", f), join(tmp, f));
    writeFileSync(join(tmp, "package.json"), '{"type":"module"}');
    return await import(join(tmp, "story.js"));
  } catch { return null; } finally { rmSync(tmp, { recursive: true, force: true }); }
}
async function fixtures() {
  const tmp = mkdtempSync(join(tmpdir(), "autofix-"));
  try {
    for (const f of readdirSync(join(pack, "scripts"))) if (f.endsWith(".js")) copyFileSync(join(pack, "scripts", f), join(tmp, f));
    writeFileSync(join(tmp, "package.json"), '{"type":"module"}');
    return (await import(join(tmp, "structures.js"))).FIXTURES ?? [];
  } catch { return []; } finally { rmSync(tmp, { recursive: true, force: true }); }
}

let out = lint();
const before = (out.match(/^(\d+) failure\(s\)/m) ?? [])[1] ?? "?";
for (let r = 0; r < 3 && !DRY; r++) { if (!round(out)) break; out = lint(); }
out = await walls(out);
out = await supports(out);
out = await pools(out);
if (DRY) round(out);
const left = (out.match(/^(\d+) failure\(s\)/m) ?? [])[1] ?? "?";
console.log(`autofix: ${fixed.length} fix(es)${DRY ? " (dry run, nothing written)" : ""}; lint: ${before} -> ${left} failure(s)`);
