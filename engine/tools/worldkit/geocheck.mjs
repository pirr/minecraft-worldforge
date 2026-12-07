// Offline walkability check of a world's map math (geo.js), without a server.
//   node tools/worldkit/geocheck.mjs addon/<id>_bp
//
// geo.js (with the map.js it reads) must export column(x, z) -> { h, kind, fluid, fluidTop, floor, tunnel }.
// It walks every route it can find and reports each step higher than 1 block:
//   ROUTES       [[x, z], ...] polylines (roads; a road over a river is a bridge)
//   STAIRS       [{ x, z0, z1 }] or [{ z, x0, x1 }] straight stairs
//   RIDGES       [{ x0, x1 }] gate tunnels, walked along z = 0
//   volcanoRoad  (old Expedition-style packs) function returning { pts: [[x, z, h], ...] }
//   WALK_CHECKS  [{ name, points: [[x, z], ...], swim }] anything else you want checked;
//                swim: true for a way across water (swimming or by boat): a water cell counts at
//                its surface (fluidTop), so getting out onto a bank more than 1 block above the
//                water fails, exactly like a 2-block step
// Coverage: if geo.js exports LANDS ([{ x0, x1 }]), every x from the first land to the last must be
// crossed by some checked walk. A gap means nothing checks how players get across there (a river,
// a chasm, a wall): add a ROUTES polyline or a WALK_CHECKS entry for it.
// Structures (houses, arches, gates) are not in geo.js - check those on a server with `col` (09-testing.md).
import { mkdtempSync, copyFileSync, existsSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const pack = process.argv[2];
if (!pack || !existsSync(join(pack, "scripts/geo.js"))) {
  console.error("usage: node tools/worldkit/geocheck.mjs addon/<id>_bp   (needs scripts/geo.js)");
  process.exit(2);
}
// the scripts folder has no package.json, so copy it with one that makes node load ES modules
const tmp = mkdtempSync(join(tmpdir(), "geocheck-"));
for (const f of readdirSync(resolve(pack, "scripts"))) if (f.endsWith(".js")) copyFileSync(resolve(pack, "scripts", f), join(tmp, f));
writeFileSync(join(tmp, "package.json"), '{"type":"module"}');
let geo;
try {
  geo = await import(join(tmp, "geo.js"));
} catch (e) {
  console.log(`FAIL geo.js / map.js could not be loaded: ${e.message}`);
  process.exit(1);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
if (typeof geo.column !== "function") {
  console.error("geo.js does not export column(x, z)");
  process.exit(2);
}

const height = (x, z, swim) => {
  const c = geo.column(x, z);
  let h = c.kind === "ridge" && c.tunnel ? c.floor : c.h;
  if (swim && c.fluid === "water" && c.fluidTop > h) h = c.fluidTop; // swimming at the surface
  return { h, c };
};
const covered = new Set();
let problems = 0;
let checked = 0;
function walk(name, pts, swim = false) {
  const bad = [];
  const wet = [];
  let prev;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) * 2));
    for (let k = 0; k <= n; k++) {
      const x = Math.round(ax + ((bx - ax) * k) / n);
      const z = Math.round(az + ((bz - az) * k) / n);
      if (prev && prev.x === x && prev.z === z) continue;
      const { h, c } = height(x, z, swim);
      if (prev && Math.abs(h - prev.h) > 1)
        bad.push(`${prev.x},${prev.z} (h ${prev.h}${prev.wet ? ", water surface" : ""}) -> ${x},${z} (h ${h}${c.fluid === "water" && swim ? ", water surface" : ""})`);
      if ((c.fluid === "lava" && c.kind !== "bridge") || (!swim && c.fluid && c.fluidTop > h + 1)) wet.push(`${x},${z} ${c.fluid}`);
      covered.add(x);
      prev = { x, z, h, wet: swim && c.fluid === "water" };
      checked++;
    }
  }
  if (bad.length) {
    problems += bad.length;
    console.log(`FAIL ${name}: ${bad.length} step(s) higher than 1 block${swim ? " (out of the water counts too: a bank must be at most 1 block above the water surface)" : ""}`);
    for (const b of bad.slice(0, 10)) console.log(`     ${b}`);
  }
  if (wet.length) {
    problems += wet.length;
    console.log(`FAIL ${name}: ${wet.length} cell(s) under liquid, e.g. ${wet.slice(0, 4).join("; ")} - build a bridge, or for a swim/boat crossing use WALK_CHECKS with swim: true`);
  }
  if (!bad.length && !wet.length) console.log(`ok   ${name}`);
}

(geo.ROUTES ?? []).forEach((r, i) => walk(`route ${i} (${r[0]} -> ${r[r.length - 1]})`, r));
(geo.STAIRS ?? []).forEach((s) => {
  const ends = geo.stairEnds ? geo.stairEnds(s) : [[s.x, s.z0], [s.x, s.z1]];
  walk(`stairs ${JSON.stringify(ends)}`, ends);
});
(geo.RIDGES ?? []).forEach((r, i) => walk(`gate tunnel ${i} (x ${r.x0}..${r.x1})`, [[r.x0 - 3, 0], [r.x1 + 3, 0]]));
if (typeof geo.volcanoRoad === "function") walk("volcano road", geo.volcanoRoad().pts.map(([x, z]) => [x, z]));
(geo.WALK_CHECKS ?? []).forEach((w) => walk(w.swim ? `${w.name} (swim)` : w.name, w.points, !!w.swim));
if (Array.isArray(geo.LANDS) && geo.LANDS.length && geo.LANDS.every((l) => Number.isFinite(l.x0) && Number.isFinite(l.x1))) {
  // from the first checked x to the last one; the walks must reach into the first and the last land
  const first = geo.LANDS.reduce((a, l) => (l.x0 < a.x0 ? l : a));
  const last = geo.LANDS.reduce((a, l) => (l.x1 > a.x1 ? l : a));
  const xs = [...covered];
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const gaps = [];
  if (lo > first.x1) gaps.push([first.x0, lo - 1]);
  if (hi < last.x0) gaps.push([hi + 1, last.x1]);
  for (let x = lo; x <= hi; x++) {
    if (covered.has(x)) continue;
    let e = x;
    while (e + 1 <= hi && !covered.has(e + 1)) e++;
    if (e - x >= 2) gaps.push([x, e]);
    x = e;
  }
  if (gaps.length) {
    problems += gaps.length;
    console.log(`FAIL coverage: no checked walk crosses x ${gaps.map(([a, b]) => `${a}..${b}`).join(", ")}`);
    console.log("     How do players get across there? Add a ROUTES polyline or a WALK_CHECKS entry (swim: true for water).");
  } else console.log(`ok   coverage: checked walks cross every x from ${lo} to ${hi}`);
} else console.log("note: geo.js exports no LANDS [{ x0, x1 }], so coverage (every x crossed by a checked walk) is not checked");
if (!geo.ROUTES) console.log("note: geo.js exports no ROUTES - export them so roads get checked");

console.log(`\n${checked} cells checked, ${problems ? `${problems} problem(s)` : "no problems"}.`);
console.log("Reminder: structures are not covered here. On a server, check gates/arches/bridge ends with `col` (09-testing.md).");
process.exit(problems ? 1 : 0);
