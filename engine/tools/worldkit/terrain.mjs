// The terrain around a place, as a map: what the ground is like where you build (2026-12-08: a Sadko structures agent wrote
// eight probe scripts of its own to print heights around a site, and ran out of context before it wrote structures.js).
//
//   node tools/worldkit/terrain.mjs addon/<id>_bp <site | x,z> [radius] [step]
//
// One cell per column (or per `step` columns). A cell is the ground height relative to the site's flat base (0 = level with
// it, +3 = three blocks higher, -2 = two lower); `~2` is water two blocks deep over the ground; `=` road; `#` a ridge or
// outer wall; `.` outside the site's circle. Rows are z (north at the top), columns x (west on the left).
// The site's flat base is world y = G + base. Heights are the map's terrain only: what structures.js builds is not shown.
import { join, resolve } from "node:path";
import { mkdtempSync, readdirSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

const [pack, where, rArg, stepArg] = process.argv.slice(2);
if (!pack || !where) {
  console.error("usage: node tools/worldkit/terrain.mjs addon/<id>_bp <site | x,z> [radius] [step]");
  process.exit(1);
}
const sdir = resolve(pack, "scripts");
const tmp = mkdtempSync(join(tmpdir(), "terrain-"));
try {
  for (const f of readdirSync(sdir)) if (f.endsWith(".js")) copyFileSync(join(sdir, f), join(tmp, f));
  writeFileSync(join(tmp, "package.json"), '{"type":"module"}');
  const geo = await import(join(tmp, "geo.js"));
  let cx, cz, base, r, name;
  const m = /^(-?\d+),(-?\d+)$/.exec(where);
  if (m) {
    [cx, cz] = [+m[1], +m[2]];
    base = geo.column(cx, cz).h;
    r = +(rArg ?? 12);
    name = `${cx},${cz}`;
  } else {
    const s = geo.SITES[where];
    if (!s) {
      console.error(`no site "${where}" - sites: ${Object.keys(geo.SITES).join(", ")}`);
      process.exit(1);
    }
    [cx, cz] = [s.x, s.z];
    base = geo.siteBase(where);
    r = +(rArg ?? (s.r ?? 10) + 4);
    name = `site ${where} (r ${s.r})`;
  }
  const step = Math.max(1, +(stepArg ?? (r > 20 ? 2 : 1)));
  const s = geo.SITES[where];
  const cell = (x, z) => {
    if (s && Math.hypot(x - s.x, z - s.z) > (s.r ?? 0) + 4 && !m) return "  .";
    const c = geo.column(x, z);
    if (c.kind === "wall" || c.kind === "ridge") return "  #";
    if (c.fluid) return `~${String(Math.max(0, (c.fluidTop ?? c.h) - c.h)).padStart(2)}`.padStart(3);
    if (c.path) return "  =";
    const d = c.h - base;
    return (d > 0 ? `+${d}` : `${d}`).padStart(3);
  };
  console.log(`terrain around ${name}: centre ${cx} ${cz}, flat base = G + ${base} (world y of the ground ${geo.G + base}, players stand at ${geo.G + base + 1})`);
  console.log(`cells: height vs the base, ~N water N deep, = road, # ridge/wall, . outside; one cell = ${step} block(s); north (−z) at the top`);
  const xs = [];
  for (let x = cx - r; x <= cx + r; x += step) xs.push(x);
  console.log("   z\\x " + xs.map((x) => String(x).padStart(4)).join(""));
  for (let z = cz - r; z <= cz + r; z += step) console.log(String(z).padStart(6) + " " + xs.map((x) => cell(x, z).padStart(4)).join(""));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
