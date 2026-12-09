// Auto-repair between the builder and the checks (stability plan, phase 1): the lint FAIL lines whose fix is a number the
// check already knows are fixed here, by the bench, instead of by another agent attempt. Each fix is printed ("FIXED ...")
// and, with AUTOFIX_LOG=<file>, appended there as one JSON line.
//   node tools/worldkit/autofix.mjs addon/<id>_bp [--playthrough <file>] [--only npc|playthrough] [--dry]
// What it fixes:
//   npc/camp spots   "story.js npc K at X Y Z: ... inside a block / it floats ...; the nearest spot it can stand on is A B C"
//                    -> fixes.js NPC_POS / CAMP_POS (repairs.js applies them in the game and in lint; story.js stays as written)
//   playthrough      "playthrough line N: `walk|stand|tpto X Y Z` - no player can stand there ...; the nearest spot players reach
//                    is A B C" (at most 3 aside, 5 up or down) and "`arrow X Y Z` - no target or pot there ...; the nearest is
//                    <id> at A B C" (at most 1 aside) -> that line of the playthrough script (default tools/<id>-playthrough.sh)
// Then lint runs again (at most 3 rounds: a moved NPC can uncover the next problem).
import { readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { join, resolve, basename, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const pack = args[0] && resolve(args[0]);
if (!pack || !existsSync(join(pack, "manifest.json"))) { console.error("usage: node tools/worldkit/autofix.mjs addon/<id>_bp [--playthrough <file>] [--only npc|playthrough] [--dry]"); process.exit(2); }
const opt = (k) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : undefined; };
const DRY = args.includes("--dry");
const ONLY = opt("--only");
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
  return { NPC_POS: get("NPC_POS"), CAMP_POS: get("CAMP_POS") };
}
function writeFixes(f) {
  const t = existsSync(FIXES) ? readFileSync(FIXES, "utf8") : "";
  const head = t.split("\n").filter((l) => l.startsWith("//")).join("\n") || "// Repairs made by the bench (tools/worldkit/autofix.mjs), not by hand: data only, repairs.js applies them.";
  writeFileSync(FIXES, `${head}\nexport const NPC_POS = ${JSON.stringify(f.NPC_POS)};\nexport const CAMP_POS = ${JSON.stringify(f.CAMP_POS)};\n`);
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
  if (ONLY !== "playthrough") {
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
  if (ONLY !== "npc" && existsSync(PT)) {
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

let out = lint();
const before = (out.match(/^(\d+) failure\(s\)/m) ?? [])[1] ?? "?";
for (let r = 0; r < 3 && !DRY; r++) { if (!round(out)) break; out = lint(); }
if (DRY) round(out);
const left = (out.match(/^(\d+) failure\(s\)/m) ?? [])[1] ?? "?";
console.log(`autofix: ${fixed.length} fix(es)${DRY ? " (dry run, nothing written)" : ""}; lint: ${before} -> ${left} failure(s)`);
