// Offline check of a template world's content (map.js, structures.js, story.js, mechanics.js).
// lint.mjs runs it for every pack made from tools/worldkit/template. It loads the content in node,
// "builds" every structure into a list instead of the world, and checks what would only show up
// on a server, or not at all: wrong ids, broken story links, gates that never open, blocks that
// would be lost outside the loaded slice, quest blocks buried in the ground.
import { isQuality } from "./quality.mjs";
import { readFileSync, readdirSync, copyFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { checkSwitchPath, switchPathsOf } from "./switchcheck.mjs";

const bare = (s) => String(s).replace(/^minecraft:/, "");
const mc = (s) => (String(s).includes(":") ? String(s) : `minecraft:${s}`);

function loadRef(refDir) {
  const j = (f) => {
    const p = join(refDir, "vanilla", f);
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
  };
  const blocksJ = j("mojang-blocks.json");
  const itemsJ = j("mojang-items.json");
  const entJ = j("mojang-entities.json");
  const enchJ = j("mojang-enchantments.json");
  if (!blocksJ || !itemsJ || !entJ) return null;
  const blocks = new Map(blocksJ.data_items.map((b) => [b.name, (b.properties ?? []).map((p) => p.name)]));
  const props = new Map(blocksJ.block_properties.map((p) => [p.name, p.values.map((v) => v.value)]));
  const items = new Set(itemsJ.data_items.map((i) => i.name));
  const entities = new Set(entJ.data_items.map((e) => e.name));
  const ench = new Set((enchJ?.data_items ?? []).flatMap((e) => [bare(e.name), e.value ? bare(e.value) : null]).filter(Boolean));
  return { blocks, props, items, entities, ench };
}

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** "did you mean" candidates: ids sharing a word with the name, closest first. */
function suggest(name, pool) {
  const n = bare(name);
  const words = n.split("_").filter((w) => w.length > 2);
  const cands = [...pool].map(bare).filter((p) => words.some((w) => p.includes(w)) || lev(n, p) <= 3);
  return cands.sort((a, b) => lev(n, a) - lev(n, b)).slice(0, 4);
}

export async function checkContent(pack, refDir, { fail, warn, ok, inspect }) {
  const sdir = join(pack, "scripts");
  const src = Object.fromEntries(readdirSync(sdir).filter((f) => f.endsWith(".js")).map((f) => [f, readFileSync(join(sdir, f), "utf8")]));
  // the staged builder's split structures: each place in site_<id>.js, quest blocks in quests.js - content files like structures.js
  const splitFiles = Object.keys(src).filter((f) => /^site_\w+\.js$/.test(f) || f === "quests.js").sort();
  const ref = loadRef(refDir);
  if (!ref) warn("no vanilla reference (run tools/worldkit/fetch-reference.sh): block, item and mob ids are not checked");
  // the world's own mobs (tools/worldkit/mob.mjs) are entities too
  const edir = join(pack, "entities");
  if (ref && existsSync(edir))
    for (const f of readdirSync(edir).filter((f) => f.endsWith(".json")))
      try { ref.entities.add(JSON.parse(readFileSync(join(edir, f), "utf8"))["minecraft:entity"].description.identifier); } catch {}

  // content files are data: no game imports (mechanics.js is the exception)
  for (const f of ["map.js", "structures.js", "story.js", ...splitFiles])
    if (/from\s+["']@minecraft\//.test(src[f] ?? "")) fail(`${f} imports @minecraft/... - content files are pure data; game code belongs in mechanics.js`);
  // the template's sample must be gone
  for (const f of ["map.js", "structures.js", "story.js", "mechanics.js", ...splitFiles]) {
    const lines = (src[f] ?? "").split("\n");
    const hits = lines.map((l, i) => [l, i + 1]).filter(([l]) => /образ(ец|ца|цу|цом|це)/i.test(l));
    if (hits.length) fail(`${f}: the template's sample is still there (lines ${hits.slice(0, 6).map(([, n]) => n).join(", ")}${hits.length > 6 ? ", ..." : ""}): replace it with your own content`);
  }

  // load map, structures and story in node
  const tmp = mkdtempSync(join(tmpdir(), "worldcheck-"));
  let geo, build, st, story, styles;
  try {
    for (const f of readdirSync(sdir)) if (f.endsWith(".js")) copyFileSync(join(sdir, f), join(tmp, f));
    writeFileSync(join(tmp, "package.json"), '{"type":"module"}');
    geo = await import(join(tmp, "geo.js"));
    build = await import(join(tmp, "build.js"));
    st = await import(join(tmp, "structures.js"));
    story = await import(join(tmp, "story.js"));
    // the bench's repairs of NPC and camp spots (fixes.js), applied to the story data as the engine applies them (main.js)
    if (existsSync(join(tmp, "repairs.js")) && existsSync(join(tmp, "fixes.js"))) await import(join(tmp, "repairs.js"));
    styles = await import(join(tmp, "styles.js"));
  } catch (e) {
    // where it broke: the content files' frames of the stack (2026-12-08 bremen: "id.includes is not a function" alone -
    // the agent could not tell that structures.js passed a non-string block to build.js mc())
    const frames = String(e.stack ?? "").split("\n").map((l) => /at (?:(\S+) )?\(?.*worldcheck-[^/]+\/(\w+\.js):(\d+)/.exec(l)).filter(Boolean)
      .slice(0, 5).map(([, fn, f, n]) => `${f}:${n}${fn ? ` (${fn})` : ""}`);
    fail(`content could not be loaded in node: ${e.message}${frames.length ? ` - at ${frames.join(" <- ")}` : ""}`);
    return;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const errs = [];
  let playtime = "";
  const E = (m) => errs.push(m);
  const W = (m) => warn(m);
  const L = geo.LANDS;
  const nRidges = geo.RIDGES.length;
  const landAt = (x) => geo.landIndex(Math.floor(x));
  const inLand = (x, z) => landAt(x) >= 0 && Math.abs(z) <= geo.Z_HALF;

  // ── ids ──────────────────────────────────────────────────────────────────
  const blockErr = (id, where) => {
    if (!ref) return;
    const n = mc(id);
    if (!ref.blocks.has(n)) E(`${where}: "${n}" is not a block${(() => { const s = suggest(n, ref.blocks.keys()); return s.length ? ` - did you mean ${s.join(", ")}?` : ""; })()} (lookup.mjs blocks <text>)`);
  };
  const statesErr = (id, states, where) => {
    if (!ref || !states) return;
    const known = ref.blocks.get(mc(id));
    if (!known) return;
    for (const [k, v] of Object.entries(states)) {
      if (!known.includes(k)) E(`${where}: block ${bare(id)} has no state "${k}" (its states: ${known.join(", ") || "none"}; lookup.mjs block ${bare(id)})`);
      else {
        const vals = ref.props.get(k);
        if (vals && !vals.includes(v)) E(`${where}: ${bare(id)} state ${k} = ${JSON.stringify(v)} is not allowed (allowed: ${vals.map((x) => JSON.stringify(x)).join(", ")})`);
      }
    }
  };
  const itemErr = (spec, where) => {
    if (!ref || !spec) return;
    const id = typeof spec === "string" ? spec : spec.id;
    if (!id) return E(`${where}: item without id`);
    if (!ref.items.has(mc(id))) E(`${where}: "${bare(id)}" is not an item${(() => { const s = suggest(id, ref.items); return s.length ? ` - did you mean ${s.join(", ")}?` : ""; })()} (lookup.mjs items <text>)`);
    for (const [e] of spec.ench ?? []) if (ref.ench.size && !ref.ench.has(bare(e))) E(`${where}: "${e}" is not an enchantment (lookup.mjs enchant <text>)`);
  };
  const mobErr = (type, where) => {
    if (!ref || !type) return;
    if (!ref.entities.has(mc(type))) E(`${where}: "${bare(type)}" is not an entity${(() => { const s = suggest(type, ref.entities); return s.length ? ` - did you mean ${s.join(", ")}?` : ""; })()} (lookup.mjs mob <name>)`);
  };

  // ── map ──────────────────────────────────────────────────────────────────
  for (const l of L) {
    for (const k of ["top", "sub", "path", "wet", "ridgeTop", "bridge", "rail", "gate"]) for (const b of [l[k]].flat()) if (b) blockErr(b, `map.js land ${l.id} ${k}`);
    for (const [b] of l.plants ?? []) blockErr(b, `map.js land ${l.id} plants`);
    for (const t of l.trees ?? []) if (!/_feature$/.test(t)) E(`map.js land ${l.id} trees: "${t}" is not a tree feature (names end in _feature, see styles.js)`);
  }
  // the terrain height must be a number everywhere: a map.js shape() that returns NaN makes every walk, barrier and ground
  // check meaningless (2026-12-09 wordless koschei: shape() read STAIRS' s.z, which is z0/z1 - h was NaN on the whole map; the
  // map gate passed, and the quests stage failed twice "players can walk around" a gate that was closed)
  {
    let bad;
    for (const l of L) { for (let x = l.x0; x < l.x1 && !bad; x += 3) for (let z = -geo.Z_HALF; z <= geo.Z_HALF && !bad; z += 3) { const c = geo.column(x, z); if (c.kind === "land" && !Number.isFinite(c.h)) bad = [x, z, c.h]; } if (bad) break; }
    if (bad) E(`map.js: the terrain height at ${bad[0]} ${bad[1]} is ${bad[2]} (not a number)${src["map.js"] && /export\s+function\s+shape/.test(src["map.js"]) ? " - shape() makes it: it must return c with a finite c.h; check every value it uses exists (e.g. STAIRS entries have x, z0, z1 - no z), Math.min with undefined gives NaN" : ""}. Every height, walk and barrier check reads it - nothing after this is right until it is fixed`);
  }
  // water above its bank spills: BDS water spreads up to 7 blocks over lower or level ground (2026-12-09 wordless morozko: a
  // river of level 1 on flat land (h 0) flooded the camp - the father NPC stood in water, a structures handoff could not dry it)
  {
    const spills = [];
    for (const l of L) for (let x = l.x0; x < l.x1; x++) for (let z = -geo.Z_HALF + 1; z < geo.Z_HALF; z++) {
      const c = geo.column(x, z);
      if (c.fluid !== "water" || !Number.isFinite(c.fluidTop)) continue;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = geo.column(x + dx, z + dz);
        if (n.kind === "land" && !n.fluid && Number.isFinite(n.h) && n.h < c.fluidTop) { spills.push([x, z, c.fluidTop, x + dx, z + dz, n.h]); break; }
      }
    }
    // an error where it reaches someone (an NPC or a camp within 8 blocks), a warning elsewhere (2026-12-08 terem PASS had one far off)
    const who = [...Object.entries(story?.NPCS ?? {}).map(([id, n]) => [`NPC ${id}`, n?.pos]), ...(story?.CAMPS ?? []).map((c, i) => [`camp ${i}`, c?.pos])].filter(([, p]) => p);
    const near = spills.map((sp) => [sp, who.find(([, p]) => Math.hypot(p.x - sp[3], p.z - sp[4]) <= 8)]).filter(([, w]) => w);
    const show = near.length ? near.map(([sp]) => sp).slice(0, 3) : spills.slice(0, 3);
    if (spills.length) (near.length ? E : W)(`map.js: water spills over its bank${near.length ? ` next to ${near[0][1][0]}` : ""} - at ${show.map(([x, z, t, bx, bz, h]) => `${x} ${z} the water's top is y ${geo.G + t}, the bank ${bx} ${bz} is ground y ${geo.G + h}`).join("; ")}. In the game it runs out over the land (up to 7 blocks: camps, paths, NPCs end up in water). Make RIVERS/lake level at least 1 below the banks (level <= bank h - 1), or raise the banks`);
  }
  for (const [id, s] of Object.entries(geo.SITES)) {
    const i = landAt(s.x);
    if (i < 0) E(`map.js site ${id} (x ${s.x}) is not inside a land (it is on a ridge or outside the map)`);
    else if (s.x - s.r < L[i].x0 || s.x + s.r > L[i].x1) W(`map.js site ${id}: x ${s.x - s.r}..${s.x + s.r} reaches out of land ${L[i].id} (x ${L[i].x0}..${L[i].x1})`);
    if (Math.abs(s.z) + s.r > geo.Z_HALF - 2) W(`map.js site ${id}: z ${s.z - s.r}..${s.z + s.r} reaches the outer wall (|z| <= ${geo.Z_HALF - 2} is safe)`);
  }

  // ── structures: a dry run ────────────────────────────────────────────────
  const rec = [];
  let cur;
  build.setWriter({
    fill: (a, b, blk) => rec.push({ sx: cur, a, b, blk }),
    set: (p, blk) => rec.push({ sx: cur, a: p, b: p, blk }),
  });
  const SLICE = 48;
  // ready-made buildings (PREFABS) are placed first, whole; their blocks come from the library's JSON
  const PREFAB_LIB = join(refDir, "../../../tools/worldkit/prefab/lib");
  for (const pf of st.PREFABS ?? []) {
    if (!pf || typeof pf.name !== "string" || ![pf.x, pf.y, pf.z].every(Number.isFinite)) {
      E(`structures.js PREFABS: each entry must be prefab(name, x, y, z), got ${JSON.stringify(pf)}`);
      continue;
    }
    const jf = join(PREFAB_LIB, pf.name, `${pf.name}.json`);
    if (!existsSync(jf)) {
      const have = existsSync(PREFAB_LIB) ? readdirSync(PREFAB_LIB).join(", ") : "none";
      E(`structures.js PREFABS: no prefab "${pf.name}" in tools/worldkit/prefab/lib (there: ${have})`);
      continue;
    }
    if (!existsSync(join(pack, "structures", "prefab", `${pf.name}.mcstructure`)))
      E(`prefab ${pf.name}: the pack has no structures/prefab/${pf.name}.mcstructure - copy it: mkdir -p ${pack}/structures/prefab && cp tools/worldkit/prefab/lib/${pf.name}/${pf.name}.mcstructure ${pack}/structures/prefab/`);
    const V = JSON.parse(readFileSync(jf, "utf8"));
    const S3 = V.size;
    const li0 = geo.landIndex(pf.x), li1 = geo.landIndex(pf.x + S3.x - 1);
    if (li0 < 0 || li0 !== li1) E(`prefab ${pf.name}: x ${pf.x}..${pf.x + S3.x - 1} must lie inside one land (lands: ${L.map((l) => `${l.x0}..${l.x1 - 1}`).join(", ")})`);
    if (Math.max(Math.abs(pf.z), Math.abs(pf.z + S3.z - 1)) > geo.Z_HALF) E(`prefab ${pf.name}: z ${pf.z}..${pf.z + S3.z - 1} reaches outside |z| <= ${geo.Z_HALF} (raise Z_HALF in map.js or move it)`);
    // the ground under it: its bottom layer should sit at the ground or one below
    const gys = [];
    for (let x = pf.x; x < pf.x + S3.x; x += 4) for (let z = pf.z; z < pf.z + S3.z; z += 4) gys.push(geo.ground(x, z));
    const hi = Math.max(...gys), lo = Math.min(...gys);
    if (hi > pf.y + 2) W(`prefab ${pf.name}: the ground under it reaches y ${hi - 1}, above its bottom (y ${pf.y}) - its ground floor is cut into the hill. Flatten a site under it (map.js SITES, r >= ${Math.ceil(Math.hypot(S3.x, S3.z) / 2)}) and use y = siteY(site) - 1`);
    if (lo < pf.y - 2) W(`prefab ${pf.name}: the ground under it drops to y ${lo - 1}, ${pf.y - lo + 1} below its bottom - it floats there. Flatten a site under it and use y = siteY(site) - 1`);
    V.blockLayersBottomToTop.forEach((layer, dy) =>
      layer.forEach((row, dz) => {
        const chars = [...row];
        for (let dx = 0; dx < chars.length; ) {
          let e = dx;
          while (e + 1 < chars.length && chars[e + 1] === chars[dx]) e++;
          const k = V.key[chars[dx]];
          const blk = chars[dx] === " " ? "minecraft:air" : { id: k.typeId, states: k.properties };
          rec.push({ sx: pf.x, a: { x: pf.x + dx, y: pf.y + dy, z: pf.z + dz }, b: { x: pf.x + e, y: pf.y + dy, z: pf.z + dz }, blk, pf: pf.name });
          dx = e + 1;
        }
        // air the rows leave out (trailing) is air in the structure too
        if (chars.length < S3.x) rec.push({ sx: pf.x, a: { x: pf.x + chars.length, y: pf.y + dy, z: pf.z + dz }, b: { x: pf.x + S3.x - 1, y: pf.y + dy, z: pf.z + dz }, blk: "minecraft:air", pf: pf.name });
      })
    );
  }
  for (const [sx, fn] of [...(st.STRUCTURES ?? [])]) {
    if (!Number.isFinite(sx) || typeof fn !== "function") {
      E(`structures.js STRUCTURES: each entry must be [x, function], got ${JSON.stringify([sx, typeof fn])}`);
      continue;
    }
    cur = sx;
    try {
      fn();
    } catch (e) {
      E(`structures.js: the structure at x=${sx} throws: ${e.message}`);
    }
  }
  const seenIds = new Set();
  const outside = new Map();
  for (const r of rec) {
    if (r.pf) continue; // prefab blocks come from the game itself
    const id = typeof r.blk === "string" ? r.blk : r.blk?.id;
    if (!id) {
      E(`structures.js (structure at x=${r.sx}): a block is ${JSON.stringify(r.blk)} - use an id string or P(id, states)`);
      continue;
    }
    const key = `${id}|${JSON.stringify(r.blk.states ?? {})}`;
    if (!seenIds.has(key)) {
      seenIds.add(key);
      blockErr(id, `structures.js (structure at x=${r.sx})`);
      if (typeof r.blk === "object") statesErr(id, r.blk.states, `structures.js (structure at x=${r.sx})`);
    }
    const k = Math.floor((r.sx - geo.GEN_X0) / SLICE);
    const lo = geo.GEN_X0 + k * SLICE - 24;
    const hi = geo.GEN_X0 + (k + 1) * SLICE - 1 + 24;
    const xs = [r.a.x, r.b.x];
    const zs = [r.a.z, r.b.z];
    if (Math.min(...xs) < lo || Math.max(...xs) > hi || Math.max(...zs.map(Math.abs)) > geo.WALL_Z) {
      const o = outside.get(r.sx) ?? { lo, hi, min: Infinity, max: -Infinity, zmax: 0 };
      o.min = Math.min(o.min, ...xs);
      o.max = Math.max(o.max, ...xs);
      o.zmax = Math.max(o.zmax, ...zs.map(Math.abs));
      outside.set(r.sx, o);
    }
  }
  for (const [sx, o] of outside)
    if (o.min >= o.lo && o.max <= o.hi) E(`structures.js: the structure listed at x=${sx} places blocks at z up to ±${o.zmax}, past the world wall at z ±${geo.WALL_Z} - those blocks are lost without an error. Keep every block within z -${geo.WALL_Z}..${geo.WALL_Z}`);
    else E(`structures.js: the structure listed at x=${sx} places blocks at x ${o.min}..${o.max}, but only x ${o.lo}..${o.hi} is loaded while it is built - those blocks are lost without an error. List it at the x where it stands, or split it`);
  /** The block the last structure write left at a point, or undefined if no structure wrote there. */
  const lastWriteAt = (x, y, z) => {
    for (let i = rec.length - 1; i >= 0; i--) {
      const r = rec[i];
      if (x < Math.min(r.a.x, r.b.x) || x > Math.max(r.a.x, r.b.x) || y < Math.min(r.a.y, r.b.y) || y > Math.max(r.a.y, r.b.y) || z < Math.min(r.a.z, r.b.z) || z > Math.max(r.a.z, r.b.z)) continue;
      return String(typeof r.blk === "string" ? r.blk : r.blk?.id);
    }
    return undefined;
  };
  const terrainSolid = (x, y, z) => y <= geo.G + geo.column(x, z).h;
  const solidAt = (x, y, z) => {
    const w = lastWriteAt(x, y, z);
    return w !== undefined ? !/(^|:)(air|water|lava)$/.test(w) : terrainSolid(x, y, z);
  };

  // a structure that clears a river's or lake's bank opens it: the water runs out over the land (2026-12-09 wordless morozko:
  // the camp's clearing (r 10 at x 14, down to y -60) cut the bank of the brook at x 23; the brook flooded the camp and the
  // father NPC stood in water; two structures handoffs could not find why)
  {
    const cut = [];
    for (const l of L) for (let x = l.x0; x < l.x1 && cut.length < 3; x++) for (let z = -geo.Z_HALF + 1; z < geo.Z_HALF && cut.length < 3; z++) {
      const c = geo.column(x, z);
      if (c.fluid !== "water" || !Number.isFinite(c.fluidTop)) continue;
      const wy = geo.G + c.fluidTop;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = geo.column(x + dx, z + dz);
        if (n.fluid || n.kind !== "land" || geo.G + n.h < wy) continue; // a bank as high as the water at least
        const w = lastWriteAt(x + dx, wy, z + dz);
        if (w !== undefined && /(^|:)air$/.test(w)) {
          const r = [...rec].reverse().find((r) => x + dx >= Math.min(r.a.x, r.b.x) && x + dx <= Math.max(r.a.x, r.b.x) && wy >= Math.min(r.a.y, r.b.y) && wy <= Math.max(r.a.y, r.b.y) && z + dz >= Math.min(r.a.z, r.b.z) && z + dz <= Math.max(r.a.z, r.b.z));
          cut.push(`${x + dx} ${wy} ${z + dz} (the structure listed at x=${r?.sx})`); break;
        }
      }
    }
    // a warning: the water spread check below fails it where the water reaches an NPC, a camp or a lever (koschei's stream_bank
    // site cuts its brook's bank on purpose, and nobody stands there)
    if (cut.length) W(`structures.js: a structure clears the bank of the water next to it - air at ${cut.join(", ")}. In the game the water runs out over the land up to 7 blocks (into camps, onto paths, around NPCs). Keep the clearing off the bank (a smaller site r, or a site further from the river), or rebuild the bank there with a solid block`);
  }
  // ── quest blocks ─────────────────────────────────────────────────────────
  const fixtures = st.FIXTURES ?? [];
  // a coordinate that is not a number (2026-12-09 wordless koschei: `const [gx, , gz] = TOWER.gate` on an [x, z] pair left gz
  // undefined; the barrier's z was NaN and the only line was "the twist's barriers are not at the plan's site")
  for (const [id, b] of Object.entries(st.BARRIERS ?? {}))
    for (const [p, q] of b?.boxes ?? []) {
      const bad = ["x", "y", "z"].filter((k) => !Number.isFinite(p?.[k]) || !Number.isFinite(q?.[k]));
      if (bad.length) { E(`BARRIERS.${id}: its box ${JSON.stringify([p, q])} has ${bad.join(", ")} that is not a number - a destructured array is shorter than you think ([x, z] read as [x, y, z]?) or a name is undefined; the barrier is never placed`); break; }
    }
  for (const f of fixtures) {
    const bad = ["x", "y", "z"].filter((k) => !Number.isFinite(f?.[k]));
    if (bad.length) E(`FIXTURES ${f?.id}: ${bad.join(", ")} is not a number (${JSON.stringify({ x: f?.x, y: f?.y, z: f?.z })}) - a destructured array is shorter than you think ([x, z] read as [x, y, z]?) or a name is undefined`);
  }
  // a target or a pot is shot: the block right over it must be open (2026-12-09 wordless morozko: pots on the ice wall's shelves
  // under spruce planks; lint was clean, the playthrough's arrow stopped on the shelf and the step agent could not move it)
  for (const f of fixtures) {
    if (!/(^|:)(target|decorated_pot)$/.test(f.block ?? "") || !Number.isFinite(f.y)) continue;
    const fy = Math.floor(f.y), over = lastWriteAt(f.x, fy + 1, f.z);
    if (over && !/(^|:)(air|light_block\w*|structure_void|snow_layer|\w*carpet|torch|lantern)$/.test(over))
      E(`structures.js fixture ${f.id}: the ${bare(f.block)} at ${f.x} ${fy} ${f.z} lies right under ${bare(over)} (y ${fy + 1}) - an arrow from above stops on it; leave the block over a pot or target open (a shelf one block higher, or the pot at the shelf's front edge)`);
  }
  const markers = st.MARKERS ?? [];
  const barriers = st.BARRIERS ?? {};
  const fixIds = new Set();
  // mechanics.js + the step modules it wires (staged builder: scripts/step_<id>.js set flags, start fights, own HANDLERS)
  const mech = [src["mechanics.js"] ?? "", ...Object.keys(src).filter((f) => /^step_\w+\.js$/.test(f)).sort().map((f) => src[f])].join("\n");
  // a local that shadows the function it calls: `const hits = hits()` throws "hits is not initialized" on every call (2026-12-07 terem r7)
  for (const f of ["mechanics.js", ...Object.keys(src).filter((f) => /^step_\w+\.js$/.test(f))]) {
    for (const m of (src[f] ?? "").matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?\1\s*\(/g))
      E(`${f}: "${m[0].trim()}" - the new local hides the function ${m[1]}() it calls, so it throws "${m[1]} is not initialized" at run time; name the local differently`);
  }
  const handlerNames = new Set([...mech.matchAll(/HANDLERS\s*\.\s*(\w+)\s*=/g), ...mech.matchAll(/HANDLERS\s*\[\s*["'](\w+)["']\s*\]\s*=/g)].map((m) => m[1]));
  const objLit = /export\s+const\s+HANDLERS\s*=\s*\{([\s\S]*?)\n\};/.exec(mech);
  if (objLit) for (const m of objLit[1].matchAll(/^\s*(\w+)\s*[:(]/gm)) handlerNames.add(m[1]);
  if (!/export\s+const\s+HANDLERS\b/.test(mech)) E("mechanics.js must export HANDLERS (export const HANDLERS = {})");
  // the campaign's own fight loop and reset, called from world code (2026-12-09 sadko reference: a leftover diagnostic in
  // mechanics.js ran tickFights(() => true) every second - fights started anywhere, out of turn, and were abandoned)
  for (const m of mech.matchAll(/\b(tickFights|resetAllFights)\s*\(/g)) { E(`mechanics code calls ${m[1]}() - that is the campaign's own (campaign.js runs it); a second call starts or clears fights out of turn. Remove it (start a manual fight with startFight(id))`); break; }
  // a step module's handler group with no FIXTURES at all: nothing in the world calls it (2026-12-09 wordless morozko: quests.js
  // made the pots from site_el.js POTS, which its build function fills - at import it is [], so the pots step had no pots, lint
  // saw none, and the playthrough's arrows hit nothing)
  {
    const have = new Set(fixtures.map((f) => f?.group));
    const stepSrc = (id) => { try { return readFileSync(join(pack, "scripts", `step_${id}.js`), "utf8"); } catch { return ""; } };
    for (const m of mech.matchAll(/^HANDLERS\.(\w+) = \(\.\.\.a\) => m_(\w+)\.HANDLERS\.\1\(/gm))
      if (!have.has(m[1]) && new RegExp(`^HANDLERS\\s*(\\.\\s*${m[1]}|\\[\\s*["']${m[1]}["']\\s*\\])\\s*=`, "m").test(stepSrc(m[2])))
        E(`step_${m[2]}.js HANDLERS.${m[1]}: no fixture in FIXTURES has group "${m[1]}", so nothing calls it. If quests.js builds them from an array a site module exports (E.POTS...), that array is empty when quests.js loads - a build function fills it later; compute the positions at module level (const POTS = [...] from fixed numbers), not inside the build`);
  }
  // 2026-12-07 sadko: answer buttons and a plate for a talk riddle got an empty HANDLERS stub (to quiet the rule below) and nothing
  // read them - children press them and nothing happens. A pressed group with only an empty handler must be read by some code.
  {
    const pressed = new Map();
    for (const f of fixtures) if (f?.group && /(_button|lever|pressure_plate)$/.test(bare(f.block ?? ""))) (pressed.get(f.group) ?? pressed.set(f.group, []).get(f.group)).push(f.id);
    for (const [g, ids] of pressed) {
      const empty = new RegExp(`(HANDLERS\\s*\\.\\s*${g}\\s*=|\\b${g}\\s*:)\\s*\\(\\s*\\)\\s*=>\\s*\\{\\s*\\}`).test(mech);
      const real = new RegExp(`(HANDLERS\\s*\\.\\s*${g}\\s*=|\\b${g}\\s*:)\\s*(async\\s*)?\\((?!\\s*\\)\\s*=>\\s*\\{\\s*\\})`).test(mech.replace(/HANDLERS\s*\.\s*\w+\s*=\s*\(\.\.\.a\)\s*=>[^;\n]*/g, ""));
      const read = ids.some((id) => new RegExp(`["'\`]${id}["'\`]`).test(mech)) || new RegExp(`group\\s*===?\\s*["'\`]${g}["'\`]`).test(mech);
      // the staged builder's stub for a step not built yet (`HANDLERS.g = () => {}; // stub: ...`) is not that step's mechanic
      // (2026-12-07 sadko r2: step 0 failed 3 times on the stub of the gates step's buttons)
      const stub = new RegExp(`HANDLERS\\s*\\.\\s*${g}\\s*=\\s*\\(\\s*\\)\\s*=>\\s*\\{\\s*\\}\\s*;?\\s*//\\s*stub:`).test(mech);
      if (empty && !real && !read && !stub) E(`structures.js group "${g}" (${ids.join(", ")}): players press these, but HANDLERS.${g} is empty and no code reads them - pressing does nothing. Make them part of a step's mechanic (a real handler) or build them as decoration with at()/box(), not fixture()`);
    }
  }
  for (const f of fixtures) {
    const w = `structures.js fixture ${f.id}`;
    if (!f.id || !f.group || !Number.isFinite(f.x) || !Number.isFinite(f.y) || !Number.isFinite(f.z) || !f.block) {
      E(`${w}: needs id, group, x, y, z, block (use fixture(id, group, x, z, block, states, dy))`);
      continue;
    }
    if (fixIds.has(f.id)) E(`${w}: the id is used twice`);
    fixIds.add(f.id);
    blockErr(f.block, w);
    statesErr(f.block, f.states, w);
    if (!handlerNames.has(f.group)) E(`${w}: group "${f.group}" has no HANDLERS.${f.group} in mechanics.js (add one; an empty () => {} is fine for blocks a TICK checks)`);
    if (!inLand(f.x, f.z)) E(`${w}: at ${f.x} ${f.z} is not inside a land`);
    else if (terrainSolid(f.x, f.y, f.z) && lastWriteAt(f.x, f.y, f.z) === undefined) E(`${w}: y ${f.y} is inside the ground (the first air block there is y ${geo.ground(f.x, f.z)})`);
    if (/_button$/.test(f.block) && f.states?.facing_direction === undefined) E(`${w}: a button needs states { facing_direction: 1 } (on top of a block) or 2-5 (on a wall) - without it the button hangs from the block above and drops (measured 2026-12-07)`);
    // an item frame hangs on the block on its back side (facing_direction 0 down: the block above, 1 up: below, 2 north: z+1,
    // 3 south: z-1, 4 west: x+1, 5 east: x-1); with nothing there BDS drops it silently (measured 2026-12-09 on 1.26.70: in air
    // "Block placed" but the cell stays air; on the ground with facing 1 or on a wall it stays). koschei: a glow_frame 1 above
    // the ground with no facing failed the step-0 selftest twice as "minecraft:air ... (want glow_frame)".
    // a button the same way (2026-12-09 koschei rerun: a stone_button with facing_direction 0 - under the block above - with air
    // above it; the step-0 selftest found air)
    if (/(^|:)((glow_)?frame|\w+_button)$/.test(f.block) && inLand(f.x, f.z)) {
      const fd = f.states?.facing_direction ?? 0;
      const back = [[0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0]][fd] ?? [0, 1, 0];
      const [bx, by, bz] = [f.x + back[0], f.y + back[1], f.z + back[2]];
      if (!solidAt(bx, by, bz)) E(`${w}: ${bare(f.block)} with facing_direction ${fd}${f.states?.facing_direction === undefined ? " (none given: 0, hanging under the block above)" : ""} hangs on ${bx} ${by} ${bz}, which is not solid - it is not placed at all. Put it on the ground (dy 0, states { facing_direction: 1 }) or on a wall's face (2-5: north, south, west, east of the wall block)`);
    }
    if (!inLand(f.x, f.z)) {}
    else if (/pressure_plate|_button|lever|carpet/.test(f.block) && (f.states?.facing_direction ?? 1) === 1 && !solidAt(f.x, f.y - 1, f.z)) W(`${w}: nothing solid under it at y ${f.y - 1} - it will drop or float (ground is y ${geo.ground(f.x, f.z)})`);
  }
  const mIds = new Set();
  for (const m of markers) {
    const w = `structures.js marker ${m.id}`;
    if (mIds.has(m.id)) E(`${w}: the id is used twice`);
    mIds.add(m.id);
    blockErr(m.block, w);
    if (!inLand(m.x, m.z)) E(`${w}: at ${m.x} ${m.z} is not inside a land`);
  }
  for (const [id, b] of Object.entries(barriers)) {
    const w = `structures.js barrier ${id}`;
    if (!b?.boxes?.length || !b.block) {
      E(`${w}: needs boxes and block (use barrier(x0, y0, z0, x1, y1, z1, block, opts))`);
      continue;
    }
    blockErr(b.block, w);
    if (b.openBlock) blockErr(b.openBlock, w);
  }

  // ── story ────────────────────────────────────────────────────────────────
  const { WORLD, CHAPTERS, NPCS, CAMPS, FIGHTS } = story;
  const SIDE = story.SIDE ?? [];
  const REWARDS = story.REWARDS ?? {};
  const TALK = story.TALK ?? {};
  for (const [k, v] of Object.entries({ WORLD, CHAPTERS, NPCS, CAMPS, FIGHTS })) if (v === undefined) E(`story.js must export ${k}`);
  if (!CHAPTERS || !NPCS || !CAMPS || !FIGHTS) return finish();
  const setsFlag = new Set([...mech.matchAll(/setFlag\(\s*["'`]([\w-]+)["'`]\s*\)/g)].map((m) => m[1]));
  // engine mechanics that set their flag themselves: switchPath({ flag: "x", ... }) (M27)
  for (const m of mech.matchAll(/switchPath\(\s*\{[^}]*?flag:\s*["'`]([\w-]+)["'`]/g)) setsFlag.add(m[1]);
  const anyDynamicSetFlag = /setFlag\(\s*[^"'`\s)]/.test(mech);
  const zoneOf = (x) => geo.zoneAt(x);

  // NPCs and camps
  for (const [id, n] of Object.entries(NPCS)) {
    if (!n?.pos || !n.name) E(`story.js NPCS.${id}: needs name and pos (pos: site("<site>", dx, dz))`);
    else if (!inLand(n.pos.x, n.pos.z)) E(`story.js NPCS.${id}: pos ${Math.round(n.pos.x)} ${Math.round(n.pos.z)} is not inside a land`);
    const NPC_MOBS = ["npc", "villager_v2", "cat", "ocelot", "fox", "wolf", "parrot", "chicken", "cow", "mooshroom", "pig", "sheep", "rabbit", "donkey", "horse", "goat", "llama", "panda", "polar_bear", "frog", "turtle", "axolotl", "allay", "iron_golem", "snow_golem", "armadillo", "camel", "sniffer"];
    // an NPC standing in water (2026-12-09 wordless morozko: the father stood in the camp's pond; only the step-0 selftest saw it)
    if (n?.pos && inLand(n.pos.x, n.pos.z)) {
      const x = Math.floor(n.pos.x), z = Math.floor(n.pos.z), col = geo.column(x, z), g = geo.ground(x, z);
      const at = (y) => lastWriteAt(x, y, z) ?? (col.fluid && y <= geo.G + col.fluidTop ? col.fluid : "air");
      const wet = [g, g + 1].filter((y) => /(^|:)(water|flowing_water|lava)$/.test(at(y)));
      // under water by design (Садко's sea tsar): only type "npc" stays on the floor - a villager or an animal floats up
      // (measured 2026-12-09 on BDS 1.26.70: villager_v2 with slowness 255 rose to the surface of a 9-deep pool in 20 s, npc stayed)
      const npcType = String(n.type ?? "npc").replace(/^minecraft:/, "");
      if (wet.length && npcType === "npc" && !wet.some((y) => /lava/.test(at(y)))) {
        // it must stand on the floor, not hang in the water (2026-12-08 sadko: "npc starik spot: stands on minecraft:water")
        const py = Number.isFinite(n.pos.y) ? Math.floor(n.pos.y) : g;
        if (/(^|:)(water|flowing_water|air)$/.test(at(py - 1))) E(`story.js NPCS.${id}: pos ${x} ${py} ${z} hangs in the water (${at(py - 1).replace("minecraft:", "")} under it) - an NPC under water stands on the floor: y ${g} there`);
      }
      else if (wet.length && !/lava/.test(at(wet[0]))) E(`story.js NPCS.${id}: pos ${x} ${z} is under water (y ${wet.join(", ")}) and its type is "${npcType}" - a villager or an animal floats up to the surface and leaves its place; under water only type "npc" stays on the floor (or move it onto dry ground)`);
      else if (wet.length) E(`story.js NPCS.${id}: pos ${x} ${z} - the NPC would stand in ${at(wet[0]).replace("minecraft:", "")} (y ${wet.join(", ")}); move pos onto dry ground (site(site, dx, dz) a few blocks aside)`);
    }
    if (n?.type && !NPC_MOBS.includes(String(n.type).replace(/^minecraft:/, ""))) E(`story.js NPCS.${id}.type "${n.type}": a character is one of ${NPC_MOBS.join(", ")} (they stand still and never hit back - 05)`);
  }
  L.forEach((l, i) => {
    const c = CAMPS[i];
    if (!c) E(`story.js CAMPS: land ${i} (${l.id}) has no camp - CAMPS needs one entry per land, in land order`);
    else {
      if (c.land !== i) E(`story.js CAMPS[${i}]: land should be ${i} (one camp per land, in land order)`);
      if (!c.pos || landAt(c.pos.x) !== i) E(`story.js CAMPS[${i}] (${c.name}): pos is not in land ${i} (${l.id})`);
      if (!(c.r > 0)) E(`story.js CAMPS[${i}]: needs r (radius, e.g. 9)`);
      const sid = c.pos && geo.nearSite(c.pos.x, c.pos.z);
      if (c.pos && (!sid || geo.SITES[sid].r < 10)) W(`story.js CAMPS[${i}]: put the camp in a site with r >= 10 (camp(id) builds tents up to 11 blocks out)`);
    }
  });

  // fights
  const TRIG = ["step", "auto", "side", "manual"];
  for (const [id, f] of Object.entries(FIGHTS)) {
    const w = `story.js FIGHTS.${id}`;
    if (!Number.isInteger(f.land) || f.land < 0 || f.land >= L.length) E(`${w}: land must be 0..${L.length - 1}`);
    if (!TRIG.includes(f.trigger)) E(`${w}: trigger must be one of ${TRIG.join(", ")}`);
    if (!Array.isArray(f.center) || zoneOf(f.center[0]) !== f.land) E(`${w}: center ${JSON.stringify(f.center)} is not in land ${f.land}`);
    for (const s of f.spawns ?? []) if (zoneOf(s[0]) !== f.land || Math.abs(s[1]) > geo.Z_HALF) E(`${w}: spawn ${JSON.stringify(s.map(Math.round))} is not in land ${f.land}`);
    if (!f.spawns?.length) E(`${w}: needs spawns: [[x, z], ...]`);
    if (!f.boss && !f.waves?.length) E(`${w}: needs waves (or a boss)`);
    for (const wave of f.waves ?? []) for (const m of wave) mobErr(m.type, w), m.rider && mobErr(m.rider, w);
    if (f.boss) {
      mobErr(f.boss.type, `${w} boss`);
      if (!Array.isArray(f.boss.at) || zoneOf(f.boss.at[0]) !== f.land) E(`${w}: boss.at is not in land ${f.land}`);
      for (const ph of f.boss.phases ?? []) for (const m of ph.adds ?? []) mobErr(m.type, `${w} boss phase`);
      // boss moves (engine bossmoves.js, 07 "Boss moves"): shown attacks, windows, fair numbers
      const b = f.boss, KINDS = { slam: { damage: 4, warn: 30 }, breath: { damage: 3, warn: 30 }, charge: { damage: 4, warn: 30 } };
      for (const m of b.moves ?? []) {
        const mm = typeof m === "string" ? { kind: m } : m;
        if (!KINDS[mm.kind]) { E(`${w}: boss move "${mm.kind}" - one of ${Object.keys(KINDS).join(", ")}`); continue; }
        const dmg = mm.damage ?? KINDS[mm.kind].damage, warn = mm.warn ?? KINDS[mm.kind].warn;
        if (dmg > 6) E(`${w}: boss move ${mm.kind} hits for ${dmg} - at most 6 (3 hearts): children must survive a mistake`);
        if (warn < 20) E(`${w}: boss move ${mm.kind} is shown for ${warn} ticks - at least 20 (1 s) to see it and step away`);
      }
      if (b.heads) {
        mobErr(b.heads.type, `${w} boss heads`);
        if (!((b.moves ?? []).some((m) => (typeof m === "string" ? m : m.kind) === "breath"))) W(`${w}: boss heads open only after they breathe - add a "breath" move`);
      }
      if (b.respawn) {
        if (f.arena && Math.hypot(b.respawn[0] - f.center[0], b.respawn[1] - f.center[1]) > f.arena.r - 1) E(`${w}: boss.respawn is outside the arena (r ${f.arena.r})`);
      } else if (b.moves || b.heads) W(`${w}: no boss.respawn [x, z]: whoever falls walks back from the camp - put it at the arena's edge`);
      if (!b.moves && !b.heads) W(`${w}: the boss has no moves - a slugfest children can't read: give it shown moves and windows (07 "Boss moves")`);
    }
    if (typeof f.arena === "string") { E(`${w}: arena "${f.arena}" is not in structures.js ARENAS (there: ${Object.keys(st.ARENAS ?? {}).join(", ") || "none"}) - declare it there: export const ARENAS = { ${f.arena}: arena(cx, cz, r, { gap }) } (build.js)`); continue; }
    if (f.arena && !barriers[f.arena.barrier]) E(`${w}: arena.barrier "${f.arena.barrier}" is not in structures.js BARRIERS (there: ${Object.keys(barriers).join(", ") || "none"}) - name one of them, or add the barrier in the ring's gap with { closed: false }`);
    // an arena's barrier is shut only while its fight runs (combat.js closes it at the start and opens it after); without
    // closed: false it stands shut from the start and the selftest fails (2026-12-09 wordless morozko: "barrier arena: expected
    // closed at start - its cells hold air x60" after story passed)
    else if (f.arena && barriers[f.arena.barrier].closed !== false) {
      const ab = barriers[f.arena.barrier];
      // a barrier with its own openFlag (a twist's or a gate's) is another barrier: { closed: false } would break that
      // (2026-12-09 wordless koschei 3: the arena was pointed at the twist's koschei_zapor)
      if (ab.openFlag) E(`story.js FIGHTS.${id}: arena.barrier "${f.arena.barrier}" is the barrier that flag "${ab.openFlag}" opens - an arena needs its own barrier: add one in the ring's gap with { closed: false } (it may share cells with ${f.arena.barrier}) and name it in arena.barrier`);
      else E(`BARRIERS.${f.arena.barrier} (the arena of FIGHTS.${id}): an arena's barrier starts open - the fight closes it while it runs; add { closed: false } to its barrier(...) (in quests.js or structures.js)`);
    }
    if (f.trigger === "side" && !SIDE.some((q) => q.type === "fight" && q.fight === id)) E(`${w}: trigger "side" but no side quest { type: "fight", fight: "${id}" }`);
  }

  // chapters and steps: every target must be reachable when the step is active
  const TYPES = ["talk", "reach", "fight", "flag"];
  const gatesOpened = new Set();
  let unlocked = 0;
  let prevLand = -1;
  const stepKeys = new Set();
  CHAPTERS.forEach((ch, ci) => {
    if (!ch.title) E(`story.js CHAPTERS[${ci}]: needs a title`);
    if (!Number.isInteger(ch.land) || ch.land < prevLand) E(`story.js CHAPTERS[${ci}]: land must be a land index, in order`);
    prevLand = ch.land ?? prevLand;
    if (!ch.steps?.length) E(`story.js CHAPTERS[${ci}]: needs steps`);
    (ch.steps ?? []).forEach((s, si) => {
      const w = `story.js step ${ci}.${si} (${s.short ?? s.type})`;
      stepKeys.add(`${ci}.${si}`);
      if (!TYPES.includes(s.type)) return E(`${w}: type must be one of ${TYPES.join(", ")} - for anything else use "flag" and a mechanic`);
      if (!s.short || !s.text) E(`${w}: needs short (<= 8 words) and text (what to do and where)`);
      else if (s.short.split(/\s+/).length > 8) W(`${w}: short has more than 8 words - it must fit on the sidebar`);
      let x;
      let what;
      if (s.type === "talk") {
        if (!NPCS[s.npc]) E(`${w}: npc "${s.npc}" is not in NPCS`);
        else [x, what] = [NPCS[s.npc].pos.x, `NPC ${s.npc}`];
        if (s.choices) {
          if (!Array.isArray(s.choices) || s.choices.length < 2) E(`${w}: choices must be a list of at least 2 { button }`);
          else if (s.choices.every((c) => c.wrong)) E(`${w}: every choice is wrong - the step can never finish`);
          for (const c of s.choices ?? []) if (!c.button) E(`${w}: every choice needs a button text`);
        }
        if (!TALK[s.npc]?.[`${ci}.${si}`]) W(`${w}: TALK.${s.npc}["${ci}.${si}"] is missing - the NPC shows its "*" text for this step`);
      } else if (s.type === "reach") {
        if (!CAMPS[s.camp]) E(`${w}: camp ${s.camp} is not in CAMPS`);
        else [x, what] = [CAMPS[s.camp].pos.x, `camp ${s.camp}`];
      } else if (s.type === "fight") {
        const f = FIGHTS[s.fight];
        if (!f) E(`${w}: fight "${s.fight}" is not in FIGHTS`);
        else {
          [x, what] = [f.center[0], `fight ${s.fight}`];
          if (f.trigger !== "step") W(`${w}: FIGHTS.${s.fight}.trigger is "${f.trigger}" - a main-step fight should use "step"`);
        }
      } else if (s.type === "flag") {
        if (!s.flag) E(`${w}: needs flag: "<id>"`);
        if (!Array.isArray(s.at) || s.at.length !== 2) E(`${w}: needs at: [x, z] (where the locator mark points)`);
        else [x, what] = [s.at[0], `at ${s.at.join(" ")}`];
        const fromChoice = CHAPTERS.some((c) => c.steps.some((t) => (t.choices ?? []).some((o) => o.flag === s.flag)));
        if (s.flag && !setsFlag.has(s.flag) && !fromChoice && !anyDynamicSetFlag) E(`${w}: nothing calls setFlag("${s.flag}") in mechanics.js - the step can never finish`);
      }
      if (x !== undefined && zoneOf(x) > unlocked) E(`${w}: ${what} is in land ${zoneOf(x)}, but only lands 0..${unlocked} are open at this step - open the gate first (a step with gate: ${unlocked})`);
      if (s.reward && !REWARDS[s.reward]) E(`${w}: reward "${s.reward}" is not in REWARDS`);
      if (s.barrier && !barriers[s.barrier]) E(`${w}: barrier "${s.barrier}" is not in structures.js BARRIERS`);
      if (s.gate !== undefined) {
        if (!Number.isInteger(s.gate) || s.gate < 0 || s.gate >= nRidges) E(`${w}: gate ${s.gate} does not exist (gates 0..${nRidges - 1})`);
        else {
          gatesOpened.add(s.gate);
          unlocked = Math.max(unlocked, s.gate + 1);
        }
      }
    });
  });
  for (let g = 0; g < nRidges; g++) if (!gatesOpened.has(g)) E(`story.js: no step opens gate ${g} (between ${L[g].id} and ${L[g + 1].id}) - add gate: ${g} to the last step of that land's chapter, or the world can't be finished`);

  // side quests
  const sideIds = new Set();
  const SIDE_TYPES = ["collect", "kill", "fight", "flag"];
  for (const q of SIDE) {
    const w = `story.js SIDE ${q.id}`;
    if (!q.id || sideIds.has(q.id)) E(`${w}: needs a unique id`);
    sideIds.add(q.id);
    if (!SIDE_TYPES.includes(q.type)) E(`${w}: type must be one of ${SIDE_TYPES.join(", ")}`);
    if (!NPCS[q.giver]) E(`${w}: giver "${q.giver}" is not in NPCS`);
    if (!Number.isInteger(q.land) || q.land < 0 || q.land >= L.length) E(`${w}: land must be 0..${L.length - 1}`);
    if (!q.title || !q.text) E(`${w}: needs title and text`);
    if (q.type === "collect") {
      const n = markers.filter((m) => m.set === q.set).length;
      if (n < (q.n ?? 1)) E(`${w}: needs ${q.n} markers of set "${q.set}", structures.js MARKERS has ${n}`);
    }
    if (q.type === "kill") for (const m of q.mobs ?? []) mobErr(m, w);
    if (q.type === "kill" && !q.mobs?.length) E(`${w}: needs mobs: ["zombie", ...]`);
    if (q.type === "fight" && !FIGHTS[q.fight]) E(`${w}: fight "${q.fight}" is not in FIGHTS`);
    if (q.type === "flag" && !setsFlag.has(q.flag) && !anyDynamicSetFlag) E(`${w}: nothing calls setFlag("${q.flag}") in mechanics.js`);
    for (const it of q.reward ?? []) itemErr(it, `${w} reward`);
  }
  // a barrier that opens on a flag but already starts open: the flag changes nothing (2026-12-07 terem r5: the new house "novyTerem"
  // was built at start because closed: false; with openBlock the CLOSED state is the empty one, so it must start closed)
  for (const [id, b] of Object.entries(barriers)) if (b.openFlag && b.closed === false && !new RegExp(`setBarrier\\(\\s*["'\`]${id}["'\`]`).test(mech)) W(`structures.js barrier ${id}: openFlag "${b.openFlag}" but closed: false - it starts open, so the flag changes nothing. Start it closed (closed: true or leave closed out); with openBlock the closed state is "${b.block ?? "its block"}" and the open state is the openBlock`);
  for (const [id, b] of Object.entries(barriers)) if (b.openFlag && !setsFlag.has(b.openFlag) && !anyDynamicSetFlag && !CHAPTERS.some((c) => c.steps.some((t) => (t.choices ?? []).some((o) => o.flag === b.openFlag)))) E(`structures.js barrier ${id}: openFlag "${b.openFlag}", but nothing calls setFlag("${b.openFlag}")`);

  // ── design checks (02-story-design.md) ─────────────────────────────────
  // every chapter declares its twist: what changes in the middle of the region
  CHAPTERS.forEach((ch, ci) => {
    if (typeof ch.twist !== "string" || ch.twist.trim().length < 15)
      E(`story.js CHAPTERS[${ci}] (${ch.title}): needs twist: "<what changes in the middle of this region, and which step or mechanic does it>" (02 §5: a twist in every region)`);
  });
  // side quests: in every region, and not all of one kind
  L.forEach((l, i) => {
    if (!SIDE.some((q) => q.land === i)) W(`story.js SIDE: land ${i} (${l.id}) has no side quest (02 §2: 1-2 per region)`);
  });
  const kinds = {};
  for (const q of SIDE) kinds[q.type] = (kinds[q.type] ?? 0) + 1;
  for (const [k, n] of Object.entries(kinds)) if (SIDE.length >= 3 && n / SIDE.length > 0.5) W(`story.js SIDE: ${n} of ${SIDE.length} side quests are "${k}" - vary them (fight, flag mechanics from 03, collect)`);
  // directions in texts must match where the target is (north = -z, south = +z)
  const dirCheck = (text, z, what) => {
    if (typeof text !== "string" || z === undefined) return;
    const t = text.toLowerCase();
    if (/(к северу|на север|север)/.test(t) && !/(к югу|на юг|юг)/.test(t) && z > 4) W(`${what}: the text says north, but the target is south of the road (z ${Math.round(z)}; north is -z)`);
    if (/(к югу|на юг|юг)/.test(t) && !/(к северу|на север|север)/.test(t) && z < -4) W(`${what}: the text says south, but the target is north of the road (z ${Math.round(z)}; south is +z)`);
  };
  CHAPTERS.forEach((ch, ci) =>
    ch.steps.forEach((s, si) => {
      const z = s.type === "flag" ? s.at?.[1] : s.type === "talk" ? NPCS[s.npc]?.pos.z : s.type === "fight" ? FIGHTS[s.fight]?.center[1] : CAMPS[s.camp]?.pos.z;
      dirCheck(s.text, z, `story.js step ${ci}.${si} text`);
    })
  );
  for (const q of SIDE) dirCheck(q.text, q.at?.[1] ?? (q.type === "fight" ? FIGHTS[q.fight]?.center[1] : undefined), `story.js SIDE ${q.id} text`);
  // children play: no frightening or one-hit monsters; armour in the rewards
  const SCARY = ["vindicator", "ravager", "evoker", "warden", "wither", "elder_guardian", "piglin_brute", "creaking"];
  for (const [id, f] of Object.entries(FIGHTS)) {
    const types = [...(f.waves ?? []).flat().map((m) => m.type), f.boss?.type, ...(f.boss?.phases ?? []).flatMap((p) => (p.adds ?? []).map((m) => m.type))].filter(Boolean).map(bare);
    for (const t of new Set(types)) if (SCARY.includes(t)) W(`story.js FIGHTS.${id}: "${t}" is too frightening or too strong for children - prefer zombie, husk, skeleton, stray, spider, drowned, witch (07)`);
  }
  if (!Object.values(REWARDS).some((r) => (r.armor ?? []).length)) W("story.js REWARDS: no reward gives armour - players stay in the leather KIT all game; give better armour every chapter or two (07)");

  // ── estimated playing time (02 §2: 40-70 minutes) ──────────────────────
  // Calibrated on played worlds: talk 0.5 (+0.5 with choices), reach 0.3, a flag mechanic 1.5,
  // a fight 1 per wave or 2.5 for a boss; side quests: collect 0.5 + 0.3 per item, kill 1 + 0.3 per
  // monster, fight like a fight, flag 1.5; walking between targets at 4.3 blocks/s.
  const posOf = (s) => {
    if (s.type === "talk") return NPCS[s.npc]?.pos;
    if (s.type === "reach") return CAMPS[s.camp]?.pos;
    if (s.type === "fight" && FIGHTS[s.fight]) return { x: FIGHTS[s.fight].center[0], z: FIGHTS[s.fight].center[1] };
    if (s.type === "flag" && s.at) return { x: s.at[0], z: s.at[1] };
    return undefined;
  };
  const stepMin = (s) => {
    if (s.type === "talk") return s.choices ? 1 : 0.5;
    if (s.type === "reach") return 0.3;
    if (s.type === "flag") return 1.5;
    return fightMin(FIGHTS[s.fight]);
  };
  const fightMin = (f) => (f?.boss ? 2.5 : (f?.waves?.length ?? 1));
  const sideMin = (q) => (q.type === "collect" ? 0.5 + 0.3 * (q.n ?? 1) : q.type === "kill" ? 1 + 0.3 * (q.n ?? 1) : q.type === "fight" ? fightMin(FIGHTS[q.fight]) : 1.5);
  let here = CAMPS[0]?.pos ?? { x: 0, z: 0 };
  let walk = 0;
  const per = [];
  CHAPTERS.forEach((ch) => {
    let m = 0;
    for (const s of ch.steps) {
      m += stepMin(s);
      const p = posOf(s);
      if (p) {
        walk += (Math.hypot(p.x - here.x, p.z - here.z) * 1.3) / 4.3 / 60;
        here = p;
      }
    }
    for (const q of SIDE.filter((q) => q.land === ch.land)) {
      m += sideMin(q);
      const pts = q.type === "collect" ? markers.filter((mk) => mk.set === q.set) : q.at ? [{ x: q.at[0], z: q.at[1] }] : q.type === "fight" && FIGHTS[q.fight] ? [{ x: FIGHTS[q.fight].center[0], z: FIGHTS[q.fight].center[1] }] : [];
      for (const p of pts) walk += (2 * Math.hypot(p.x - (NPCS[q.giver]?.pos.x ?? p.x), p.z - (NPCS[q.giver]?.pos.z ?? p.z)) * 0.6) / 4.3 / 60;
    }
    per.push(Math.round(m));
  });
  const total = Math.round(per.reduce((a, b) => a + b, 0) + walk);
  playtime = `~${total} min (chapters ${per.join(" + ")}, walking ${Math.round(walk)})`;
  // the minimum: 70% of the sheet's SIZE "~N минут" when the world folder has its SHEET.txt (pipeline/prep.sh), else 40
  // (2026-12-08: the sheets ask ~12 minutes, the fixed 40 failed 18 of 22 final lints and builders spent their time padding)
  const sheetMin = (() => { try { const t = readFileSync(join(dirname(dirname(pack)), "SHEET.txt"), "utf8"); const m = /^SIZE:.*?~\s*(\d+)\s*(мин|min)/im.exec(t); return m ? Number(m[1]) : null; } catch { return null; } })();
  const need = sheetMin ? Math.max(8, Math.round(sheetMin * 0.7)) : 40;
  if (total < need) E(`story.js: estimated playing time ${playtime} is under ${need} minutes${sheetMin ? ` (the sheet asks ~${sheetMin})` : ""} - add main steps with mechanics from 03 (a twist can be a step), side quests, fight waves. Longer walks don't count as content (02 §2, §6)`);

  // ── doors and gates must close a passage, not stand in an open field ──────
  // A barrier that opens with a flag or a step blocks the way until then. Walk around it on the
  // map (terrain heights, structure walls, the barrier itself as a wall): if one side reaches the
  // other, players simply walk past it.
  const PASSABLE = /(^|:)(air|water|short_grass|tall_grass|fern|large_fern|[a-z_]*carpet|snow_layer|[a-z_]*torch|[a-z_]*button|[a-z_]*pressure_plate|lever|[a-z_]*rail|web|waterlily|[a-z_]*mushroom|[a-z_]*sapling|deadbush|vine|poppy|dandelion|[a-z_]*tulip|cornflower|oxeye_daisy|azure_bluet|allium|blue_orchid|lily_of_the_valley|torchflower|pink_petals|sweet_berry_bush|lantern|soul_lantern|(?!iron_)[a-z_]*_door)$/;
  const idOf = (b) => (typeof b === "string" ? b : b?.id) ?? "";

  // ── v3.3: walking map with structures (arenas and parkour courses) ─────────
  // Per land: the lowest floor a player can stand on in every column (terrain, then every structure
  // write in order, closed barriers as walls). Fences, walls and bars can't be stood on or jumped.
  const FENCE = /fence|_wall$|iron_bars|pane|^(minecraft:)?border_block/;
  const grids = new Map();
  // open: every barrier open (for measuring reachability; lint itself uses closed barriers);
  // "start": as the world starts - arena barriers (closed: false) open until their fight, the rest closed
  const gridOf = (li, open = false, okey = "") => {
    const gk = `${li}${typeof open === "function" ? "f" + okey : open === "start" ? "s" : open ? "o" : ""}`;
    if (grids.has(gk)) return grids.get(gk);
    const Ld = L[li];
    const Y0 = geo.G - 12, NY = 64;
    const W_ = Ld.x1 - Ld.x0, D_ = 2 * geo.Z_HALF + 1;
    const idx = (x, y, z) => ((x - Ld.x0) * D_ + (z + geo.Z_HALF)) * NY + (y - Y0);
    const vox = new Uint8Array(W_ * D_ * NY); // 0 air, 1 solid, 2 water, 3 fence
    for (let x = Ld.x0; x < Ld.x1; x++)
      for (let z = -geo.Z_HALF; z <= geo.Z_HALF; z++) {
        const col = geo.column(x, z);
        for (let y = Y0; y <= geo.G + col.h && y < Y0 + NY; y++) vox[idx(x, y, z)] = 1;
        if (col.fluid === "water") for (let y = geo.G + col.h + 1; y <= geo.G + col.fluidTop && y < Y0 + NY; y++) vox[idx(x, y, z)] = 2;
        if (col.fluid === "lava") for (let y = geo.G + col.h + 1; y <= geo.G + col.fluidTop && y < Y0 + NY; y++) vox[idx(x, y, z)] = 3; // lava: nobody walks through or stands on it, but a bridge or a platform over it is a floor
      }
    const put = (a, b, v) => {
      for (let x = Math.max(Math.min(a.x, b.x), Ld.x0); x <= Math.min(Math.max(a.x, b.x), Ld.x1 - 1); x++)
        for (let z = Math.max(Math.min(a.z, b.z), -geo.Z_HALF); z <= Math.min(Math.max(a.z, b.z), geo.Z_HALF); z++)
          for (let y = Math.max(Math.min(a.y, b.y), Y0); y <= Math.min(Math.max(a.y, b.y), Y0 + NY - 1); y++) vox[idx(x, y, z)] = v;
    };
    for (const r of rec) {
      const id = bare(idOf(r.blk));
      put(r.a, r.b, /^(water|flowing_water)$/.test(id) ? 2 : PASSABLE.test(id) ? 0 : FENCE.test(id) ? 3 : 1);
    }
    for (const b of Object.values(barriers)) {
      if (!b.boxes?.length) continue;
      if (typeof open === "function" ? open(b) : open === true || (open === "start" && b.closed === false)) { const ob = bare(b.openBlock ?? "air"); for (const [a, c] of b.boxes) put(a, c, /^(water|flowing_water)$/.test(ob) ? 2 : PASSABLE.test(ob) ? 0 : 1); } // open: what the opening leaves
      else if (!b.openBlock) for (const [a, c] of b.boxes) put(a, c, FENCE.test(bare(b.block)) ? 3 : 1);
    }
    // the top of each column: the highest block (or water surface) with free space above it -
    // a stone over a pit, a bridge over a river, a wall's top (too high to climb), never the pit floor
    const cells = new Map();
    for (let x = Ld.x0; x < Ld.x1; x++)
      for (let z = -geo.Z_HALF; z <= geo.Z_HALF; z++) {
        let found;
        for (let y = Y0 + NY - 3; y >= Y0; y--) {
          const v = vox[idx(x, y, z)];
          if (!v) continue;
          if (v === 3) break; // a fence or wall on top: nobody stands there
          found = v === 2 ? { h: y, wet: true } : { h: y, wet: false, built: !!lastWriteAt(x, y, z) };
          break;
        }
        if (found) cells.set(`${x},${z}`, found);
      }
    const g = { Ld, cells, at: (x, z) => cells.get(`${x},${z}`), vox, idx, Y0, NY };
    grids.set(gk, g);
    return g;
  };
  /** Breadth-first walk on a land's grid: up 1, down maxDrop (3: a fall players survive); ok(x, z, cell) can forbid cells. */
  const flood = (g, start, ok, stop, maxDrop = 3) => {
    const k0 = start.join(",");
    const seen = new Map([[k0, null]]);
    const q = [start];
    while (q.length) {
      const [x, z] = q.shift();
      const c = g.at(x, z);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz, k = `${nx},${nz}`;
        if (seen.has(k)) continue;
        const n = g.at(nx, nz);
        if (!n || !ok(nx, nz, n) || n.h - c.h > 1 || c.h - n.h > maxDrop) continue;
        seen.set(k, `${x},${z}`);
        if (stop?.(nx, nz)) return { seen, end: [nx, nz] };
        q.push([nx, nz]);
      }
    }
    return { seen };
  };
  /** Where a walk (flood's seen) stops short of tx tz, and what stands in the next cell toward it - for the agent to fix that
   *  spot (2026-12-09 wordless morozko: "players can't walk to it" with no place named; the structures stage spent a context). */
  const whyStuck = (g, seen, tx, tz, isOpen = () => false) => {
    let best, bd = Infinity;
    for (const k of seen.keys()) { const [x, z] = k.split(",").map(Number), d = Math.hypot(x - tx, z - tz); if (d < bd) { bd = d; best = [x, z]; } }
    if (!best) return "";
    const [x, z] = best, c = g.at(x, z);
    const sx = Math.sign(tx - x), sz = Math.sign(tz - z);
    const [nx, nz] = Math.abs(tx - x) >= Math.abs(tz - z) ? [x + sx, z] : [x, z + sz];
    const n = g.at(nx, nz);
    const bar = Object.entries(barriers).find(([, b]) => (b.boxes ?? []).some(([p, q]) => nx >= Math.min(p.x, q.x) && nx <= Math.max(p.x, q.x) && nz >= Math.min(p.z, q.z) && nz <= Math.max(p.z, q.z)));
    const what = bar ? `barrier ${bar[0]} (${isOpen(bar[1]) ? "open then, but the ground or a structure around its opening is too high" : "closed then"})` : !n ? "a fence or wall top nobody can stand on" : n.h - c.h > 1 ? `a step up of ${n.h - c.h} blocks (y ${c.h + 1} to ${n.h + 1}; players climb 1)` : c.h - n.h > 3 ? `a drop of ${c.h - n.h} blocks` : "nothing in its way here (the way is cut further on)";
    return ` - from the camp players get no nearer than ${x} ${c.h + 1} ${z} (${Math.round(bd)} blocks away); next toward it, ${nx} ${nz}: ${what}`;
  };
  const nearCell = (g, x, z, ok = () => true, r = 3) => {
    for (let d = 0; d <= r; d++)
      for (let dx = -d; dx <= d; dx++)
        for (let dz = -d; dz <= d; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== d) continue;
          const c = g.at(Math.round(x) + dx, Math.round(z) + dz);
          if (c && ok(Math.round(x) + dx, Math.round(z) + dz, c)) return [Math.round(x) + dx, Math.round(z) + dz];
        }
    return undefined;
  };

  // Inside ready-made buildings (PREFABS) a column has several floors, so the walking map above
  // (one floor per column) sees the roof. There a 3D walk is used: feet and head free, something
  // solid below (or water), a step up of 1 with head room, a fall of up to 3.
  const prefabBoxes = (st.PREFABS ?? []).map((pf) => {
    const jf = join(refDir, "../../../tools/worldkit/prefab/lib", pf.name, `${pf.name}.json`);
    const S3 = existsSync(jf) ? JSON.parse(readFileSync(jf, "utf8")).size : { x: 0, y: 0, z: 0 };
    return { x0: pf.x, y0: pf.y, z0: pf.z, x1: pf.x + S3.x - 1, y1: pf.y + S3.y - 1, z1: pf.z + S3.z - 1 };
  });
  const inPrefab = (x, z) => prefabBoxes.find((b) => x >= b.x0 - 1 && x <= b.x1 + 1 && z >= b.z0 - 1 && z <= b.z1 + 1);
  const walker3D = (li, open = false, okey = "") => {
    const g = gridOf(li, open, okey), { vox, idx, Y0, NY, Ld } = g;
    const v = (x, y, z) => (x < Ld.x0 || x >= Ld.x1 || Math.abs(z) > geo.Z_HALF || y < Y0 || y >= Y0 + NY ? 1 : vox[idx(x, y, z)]);
    const free = (x, y, z) => { const t = v(x, y, z); return t === 0 || t === 2; };
    // in water a player swims: any water cell with water or air above is a spot (2026-12-06: underwater stages - divers reach the lake floor)
    const stand = (x, y, z) => free(x, y, z) && free(x, y + 1, z) && (v(x, y - 1, z) === 1 || v(x, y, z) === 2);
    /** stand spots in column (x, z), nearest to y first */
    const spots = (x, z, y) => { const out = []; for (let yy = Y0 + 1; yy < Y0 + NY - 2; yy++) if (stand(x, yy, z)) out.push(yy); return out.sort((a, b) => Math.abs(a - y) - Math.abs(b - y)); };
    const flood3 = (start, stop) => {
      const seen = new Map([[start.join(","), null]]), q = [start];
      const via = (k) => { const pts = []; for (let c = k; c; c = seen.get(c)) pts.push(c); return pts.reverse().filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 6)) === 0).map((c) => c.replaceAll(",", " ")).join(" -> "); };
      for (let h = 0; h < q.length; h++) {
        const [x, y, z] = q[h];
        if (v(x, y, z) === 2) for (const ny of [y - 1, y + 1]) { // swim down / up in a water column
          const k = `${x},${ny},${z}`;
          if (!seen.has(k) && stand(x, ny, z)) { seen.set(k, `${x},${y},${z}`); if (stop(x, ny, z)) return { end: [x, ny, z], seen, path: via(k) }; q.push([x, ny, z]); }
        }
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, nz = z + dz, opts = [];
          if (stand(nx, y + 1, nz) && free(x, y + 2, z)) opts.push(y + 1);
          if (v(nx, y, nz) === 2 && v(x, y, z) === 2 && stand(nx, y, nz)) opts.push(y); // swim sideways at any depth
          for (let ny = y; ny >= y - 3; ny--) {
            if (!free(nx, ny, nz) || !free(nx, ny + 1, nz)) break;
            if (stand(nx, ny, nz)) { opts.push(ny); break; }
          }
          for (const ny of opts) {
            const k = `${nx},${ny},${nz}`;
            if (seen.has(k)) continue;
            seen.set(k, `${x},${y},${z}`);
            if (stop(nx, ny, nz)) return { end: [nx, ny, nz], seen, path: via(k) };
            q.push([nx, ny, nz]);
          }
        }
      }
      return { seen };
    };
    return { stand, spots, flood3 };
  };

  // ── the story's order of flags (2026-12-07): which barriers are open when a step starts ──
  // Steps in order; a step's flags are its flag and its choices' flags; the plan's twist flag comes right after the
  // step it follows (PLAN.twist.afterStep). Checks below look at the world as players find it at a step, not with
  // every barrier shut (2026-12-07 teremok: the arena's centre was inside a building that the twist had already felled).
  const PLANJ = (() => { try { const pp = join(dirname(dirname(pack)), "PLAN.json"); return existsSync(pp) ? JSON.parse(readFileSync(pp, "utf8")) : null; } catch { return null; } })();
  const flatSteps = CHAPTERS.flatMap((ch, ci) => ch.steps.map((s, si) => ({ s, ci, si })));
  const flagsOfStep = (s) => {
    const f = [s.flag, ...(s.choices ?? []).map((o) => o.flag)].filter(Boolean);
    const tw = PLANJ?.twist, ts = tw?.flag && PLANJ.steps?.find((ps) => ps.id === tw.afterStep);
    if (ts && f.includes(ts.flag)) f.push(tw.flag);
    return f;
  };
  // 2026-12-08 khavro: a talk answer set the flag of the next plan step (M1, the key search), so that step finished the
  // moment players answered and the search was skipped. A talk choice may set only a flag no mechanic owns: the flag of a
  // talk / riddle / choice step (M6, M18) or one the plan does not name.
  if (PLANJ?.steps?.length) {
    const mechFlags = new Map(PLANJ.steps.filter((ps) => ps.flag && !["M6", "M18"].includes(ps.mechanic)).map((ps) => [ps.flag, ps]));
    for (const { s, ci, si } of flatSteps) {
      if (s.type !== "talk") continue;
      for (const o of s.choices ?? []) {
        const ps = o.flag && mechFlags.get(o.flag);
        if (ps) E(`story.js step ${ci}.${si} (${s.short}): the answer "${o.button}" sets flag "${o.flag}" of plan step ${ps.id} (${ps.mechanic}) - that step would finish when players answer, without its mechanic. A talk answer sets its own flag (a new one, e.g. "${s.npc ?? "npc"}_talked"); the step's code sets "${o.flag}"`);
      }
    }
  }
  // a step's own barrier (s.barrier) opens once the step is passed: it is listed with the flags as "#<barrier id>"
  const flagsBefore = (k) => new Set(flatSteps.slice(0, k).flatMap((x) => [...flagsOfStep(x.s), ...(x.s.barrier ? [`#${x.s.barrier}`] : [])]));
  /** gridOf/walker3D `open`: as campaign.js wantClosed - an openFlag decides alone (closed is then ignored), a step
   * barrier opens after its step, a gate (b.gate) stays shut, else b.closed; `shut` barriers are closed */
  const barrierIds = new Map(Object.entries(barriers).map(([id, b]) => [b, id]));
  const openWith = (flags, shut = []) => (b) => {
    if (shut.includes(b)) return false;
    if (b.openFlag) return flags.has(b.openFlag);
    if (b.gate !== undefined) return false;
    if (stepBarriersAll.has(barrierIds.get(b))) return flags.has(`#${barrierIds.get(b)}`);
    return b.closed === false;
  };
  const stepBarriersAll = new Set(CHAPTERS.flatMap((c) => c.steps.map((st) => st.barrier).filter(Boolean)));
  const standNear = (W3, x, z, y, r = 3) => {
    for (let d = 0; d <= r; d++) for (let dx = -d; dx <= d; dx++) for (let dz = -d; dz <= d; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== d) continue;
      const ys = W3.spots(x + dx, z + dz, y).filter((yy) => Math.abs(yy - y) <= 3);
      if (ys.length) return [x + dx, ys[0], z + dz];
    }
    return undefined;
  };

  const stepBarriers = new Set(CHAPTERS.flatMap((c) => c.steps.map((st) => st.barrier).filter(Boolean)));
  for (const [id, b] of Object.entries(barriers)) {
    if (!(b.openFlag || stepBarriers.has(id)) || b.openBlock || !b.boxes?.length) continue;
    const [a, c] = b.boxes[0];
    const x0 = Math.min(a.x, c.x), x1 = Math.max(a.x, c.x), z0 = Math.min(a.z, c.z), z1 = Math.max(a.z, c.z);
    const li = landAt(x0);
    if (li < 0) continue;
    if (inPrefab(x0, z0)) {
      const W3 = walker3D(li, "start"), y0 = Math.min(a.y, c.y); // arena walls are still open before their fight
      const sides3 = x1 - x0 <= z1 - z0 ? [[x0 - 1, (z0 + z1) >> 1], [x1 + 1, (z0 + z1) >> 1]] : [[(x0 + x1) >> 1, z0 - 1], [(x0 + x1) >> 1, z1 + 1]];
      const near3 = ([sx, sz]) => { for (let d = 0; d <= 2; d++) for (const [dx, dz] of [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]]) { const ys = W3.spots(sx + dx, sz + dz, y0).filter((y) => Math.abs(y - y0) <= 2); if (ys.length) return [sx + dx, ys[0], sz + dz]; } return undefined; };
      const A3 = near3(sides3[0]), B3 = near3(sides3[1]);
      if (!A3 || !B3) { W(`structures.js barrier ${id}: no place to stand on one side of it at y ${y0} - is it inside a wall of the building?`); continue; }
      const r3 = W3.flood3(A3, (x, y, z) => x === B3[0] && z === B3[2] && Math.abs(y - B3[1]) <= 1);
      if (r3.end) E(`structures.js barrier ${id}: players can walk around it inside the building (from ${A3.join(" ")} to ${B3.join(" ")}, via ${r3.path}) - put it in an opening between two rooms that have no other way between them (the card lists each room's openings)`);
      continue;
    }
    const Ld = L[li];
    const key = (x, z) => `${x},${z}`;
    // standing height per column, then structure blocks at feet and head height
    const H = new Map();
    for (let x = Ld.x0; x < Ld.x1; x++)
      for (let z = -geo.Z_HALF; z <= geo.Z_HALF; z++) {
        const col = geo.column(x, z);
        if (col.fluid === "lava") continue;
        H.set(key(x, z), { h: col.fluid === "water" && col.fluidTop > col.h ? col.fluidTop : col.h, low: false, high: false });
      }
    for (const r of rec) {
      const rx0 = Math.min(r.a.x, r.b.x), rx1 = Math.max(r.a.x, r.b.x);
      if (rx1 < Ld.x0 || rx0 >= Ld.x1) continue;
      const ylo = Math.min(r.a.y, r.b.y), yhi = Math.max(r.a.y, r.b.y);
      const bid = idOf(r.blk);
      const solid = !PASSABLE.test(bid);
      const fence = /fence|_wall$|iron_bars|pane/.test(bid);
      for (let x = Math.max(rx0, Ld.x0); x <= Math.min(rx1, Ld.x1 - 1); x++)
        for (let z = Math.min(r.a.z, r.b.z); z <= Math.max(r.a.z, r.b.z); z++) {
          const cell = H.get(key(x, z));
          if (!cell) continue;
          const gy = geo.G + cell.h + 1;
          if (ylo <= gy && gy <= yhi) cell.low = solid && !fence ? true : solid ? "fence" : false;
          if (ylo <= gy + 1 && gy + 1 <= yhi) cell.high = solid;
        }
    }
    const walk = (x, z) => {
      const cell = H.get(key(x, z));
      if (!cell || (x >= x0 && x <= x1 && z >= z0 && z <= z1)) return undefined; // the barrier itself
      if (cell.high || cell.low === "fence") return undefined;
      return cell.h + (cell.low ? 1 : 0);
    };
    const sides = x1 - x0 <= z1 - z0 ? [[x0 - 1, (z0 + z1) >> 1], [x1 + 1, (z0 + z1) >> 1]] : [[(x0 + x1) >> 1, z0 - 1], [(x0 + x1) >> 1, z1 + 1]];
    const near = ([sx, sz]) => {
      for (let d = 0; d <= 2; d++) for (const [dx, dz] of [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]]) if (walk(sx + dx, sz + dz) !== undefined) return [sx + dx, sz + dz];
      return undefined;
    };
    const A = near(sides[0]);
    const B = near(sides[1]);
    if (!A || !B) continue;
    const seen = new Set([key(...A)]);
    const from = new Map();
    const q = [A];
    let around;
    while (q.length && !around) {
      const [x, z] = q.shift();
      const h = walk(x, z);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        const k = key(nx, nz);
        if (seen.has(k)) continue;
        const nh = walk(nx, nz);
        if (nh === undefined || nh - h > 1 || h - nh > 3) continue;
        seen.add(k);
        from.set(k, [x, z]);
        if (nx === B[0] && nz === B[1]) around = [nx, nz];
        q.push([nx, nz]);
      }
    }
    if (around) {
      // where the way crosses the barrier's line: that is the hole to close (2026-12-09 koschei: "e.g. past 133 0" named a cell
      // in front of the gate, and the quests stage failed twice on the same line without finding the gap)
      const path = [];
      for (let c = around; c; c = from.get(key(...c))) path.push(c);
      const across = x1 - x0 <= z1 - z0 ? path.filter(([x]) => x >= x0 && x <= x1) : path.filter(([, z]) => z >= z0 && z <= z1);
      const hole = across.length ? across : path.filter(([x, z]) => z < z0 - 3 || z > z1 + 3 || x < x0 - 3 || x > x1 + 3).slice(0, 1);
      const why = hole.length ? (() => { const [hx, hz] = hole[0], cl = H.get(key(hx, hz)); return ` - the way goes through ${hx} ${hz} (players stand at y ${geo.ground(hx, hz) + (cl?.low ? 1 : 0)}): no wall block stands there at foot and head height`; })() : "";
      E(`structures.js barrier ${id}: players can walk around it (from ${A.join(" ")} to ${B.join(" ")}${why}) - a door or gate must close a passage: put it in the gap of a ring wall (ring + ringGap) or of a wall across the whole land (crossWall + crossGate), between walls, in a gorge, or on a bridge (04, 06)`);
    }
  }

  // 2026-12-07: every lever / button / plate of a plan step can be reached ON FOOT from the first camp, with the
  // barriers as they are when that step starts (open only by the flags of earlier steps). The bot's playthrough teleports
  // (site, tpto), so it never noticed that a world's gate levers stood behind the closed fences they were meant to open.
  try {
    const planPath = join(dirname(dirname(pack)), "PLAN.json");
    const PLAN = existsSync(planPath) ? JSON.parse(readFileSync(planPath, "utf8")) : null;
    const start0 = CAMPS?.[0]?.pos;
    if (PLAN?.steps?.length && start0) {
      const order = [];
      PLAN.steps.forEach((ps) => { order.push([ps.flag]); if (PLAN.twist?.afterStep === ps.id && PLAN.twist.flag) order.at(-1).push(PLAN.twist.flag); });
      // the step whose step_<id>.js handles the group (an empty stub `group: () => {}` does not count: 2026-12-07 terem r3 had
      // the stubs of two other steps in step_logs.js), else the step whose id or flag is the group's name
      const groupStep = (g) => {
        const i = PLAN.steps.findIndex((ps) => new RegExp(`HANDLERS\\s*\\.\\s*${g}\\b(?!\\s*=\\s*\\([^)]*\\)\\s*=>\\s*\\{\\s*\\})|^\\s*${g}\\s*(?::(?!\\s*\\([^)]*\\)\\s*=>\\s*\\{\\s*\\})|\\()`, "m").test(src[`step_${ps.id}.js`] ?? ""));
        if (i >= 0) return i;
        const j = PLAN.steps.findIndex((ps) => ps.id === g || ps.flag === g);
        if (j >= 0) return j;
        // before the step code exists (the quests stage): a group named like a word of the step's id or a key of its details
        // (lamps -> copper_lamps, pots -> details.pots) - the earliest such step (2026-12-09 koschei: the lamps stood behind the
        // tower door their own step opens; only step 4 saw it, after an hour of building)
        const sing = (w) => w.replace(/s$/, "");
        return PLAN.steps.findIndex((ps) => String(ps.id).split("_").some((w) => sing(w) === sing(g)) || Object.keys(ps.details ?? {}).some((k) => sing(k) === sing(g)));
      };
      for (const f of fixtures) {
        // things players press or stand on; targets and pots are shot from afar (2026-12-09: bremen's wall target stands behind
        // the wall its own shot opens, by design) - their check is the selftest's line of sight
        if (!/lever|_button|pressure_plate/.test(f.block ?? "")) continue;
        const si = groupStep(f.group);
        if (si < 0) continue;
        const li = landAt(f.x);
        if (li < 0 || landAt(start0.x) !== li || inPrefab(f.x, f.z)) continue;
        const before = new Set(order.slice(0, si).flat());
        const g = gridOf(li, (b) => b.closed === false || (b.openFlag && before.has(b.openFlag)), `reach${si}`);
        const st0 = nearCell(g, start0.x, start0.z);
        if (!st0) continue;
        const r = flood(g, st0, () => true, (x, z) => Math.max(Math.abs(x - f.x), Math.abs(z - f.z)) <= 2);
        // the grid has one surface per column: a deck or roof over a passage hides the passage (2026-12-09 wordless morozko: a
        // bridge deck over the gate in a snow wall - "can't walk to it" for every lever and lamp past it, a structures agent
        // spent its whole context on a wall that was open). Before failing, walk it in 3D.
        if (!r.end) {
          const W3 = walker3D(li, (b) => b.closed === false || (b.openFlag && before.has(b.openFlag)), `reach${si}`);
          const s3 = W3.spots(st0[0], st0[1], g.at(...st0).h + 1)[0];
          if (s3 !== undefined && W3.flood3([st0[0], s3, st0[1]], (x, y, z) => Math.max(Math.abs(x - f.x), Math.abs(z - f.z)) <= 2 && Math.abs(y - f.y) <= 3).end) continue;
        }
        // the general rule: a step's own things never stand behind the barrier that step opens - players could never get to them
        if (!r.end) {
          const own = new Set(order[si] ?? []);
          const mine = Object.entries(barriers).filter(([, b]) => b.openFlag && own.has(b.openFlag) && !before.has(b.openFlag));
          if (mine.length) {
            const open2 = (b) => b.closed === false || (b.openFlag && (before.has(b.openFlag) || own.has(b.openFlag)));
            const g2 = gridOf(li, open2, `reach${si}own`);
            const st2 = nearCell(g2, start0.x, start0.z);
            const near2 = (x, z) => Math.max(Math.abs(x - f.x), Math.abs(z - f.z)) <= 2;
            const by2D = st2 && flood(g2, st2, () => true, near2).end;
            const by3D = () => { const W3 = walker3D(li, open2, `reach${si}own`), s3 = st2 && W3.spots(st2[0], st2[1], g2.at(...st2).h + 1)[0]; return s3 !== undefined && s3 !== null && W3.flood3([st2[0], s3, st2[1]], (x, y, z) => near2(x, z) && Math.abs(y - f.y) <= 3).end; };
            if (by2D || by3D()) {
              E(`structures.js fixture ${f.id} (group ${f.group}, step ${PLAN.steps[si].id}): it stands behind ${mine.map(([id, b]) => `barrier ${id} (openFlag ${b.openFlag})`).join(", ")}, which this same step opens - players can never get to it. Put it on the camp side of the barrier (where players stand before the step is done)`);
              continue;
            }
          }
        }
        if (!r.end) E(`structures.js fixture ${f.id}: players can't walk to it from the camp when step ${PLAN.steps[si].id} starts (barriers open then: ${[...before].join(", ") || "none"})${whyStuck(g, r.seen, f.x, f.z, (b) => b.closed === false || (b.openFlag && before.has(b.openFlag)))} - it stands behind a wall or a closed barrier; the bot's teleport hides this. Put it on the players' side of what it opens`);
      }
      // 2026-12-07 teremok: the last step said "press the stake" - the stake was a stone button on the ground and players
      // did not see what to press. A step whose lever / button / plate players use says so in its text.
      const WORD = [[/_button/, /кнопк/i, "кнопку"], [/lever/, /рычаг/i, "рычаг"], [/pressure_plate/, /плит/i, "плиту"]];
      const said = new Set();
      for (const f of fixtures) {
        const w = WORD.find(([re]) => re.test(f.block ?? ""));
        const si = w ? groupStep(f.group) : -1;
        if (si < 0 || said.has(`${si}|${w[2]}`)) continue;
        const ps = PLAN.steps[si];
        const hit = flatSteps.find((x) => flagsOfStep(x.s).includes(ps.flag));
        if (!hit) continue;
        const npcLines = JSON.stringify(story.DIALOGUE?.[ps.npc] ?? story.TALK?.[ps.npc] ?? "");
        if (w[1].test(`${hit.s.short ?? ""} ${hit.s.text ?? ""} ${npcLines}`)) continue;
        said.add(`${si}|${w[2]}`);
        E(`story.js step ${hit.ci}.${hit.si} (${hit.s.short}): players use ${f.id} (${bare(f.block)}) in this step, but its text never says "${w[2]}" - name what to press and where (e.g. "нажми каменную кнопку на земле у колышка"); a pretty name alone ("колышек") leaves players looking`);
      }
    }
  } catch (e) { W(`fixture reach check skipped: ${e.message}`); }

  // ── water that runs out (2026-12-09) ─────────────────────────────────────
  // BDS water spreads: from a water block into the air beside it (up to 7 blocks over a floor) and down into air under it. The
  // terrain model fills rivers and lakes to their level, the structures may clear or lower a bank, a barrier or a build may put
  // water where nothing holds it. Spread it over the land's blocks as they are at the start and see what it reaches: NPCs,
  // camps, levers, buttons, plates (wordless morozko: a camp's clearing let the brook flood the father NPC).
  try {
    for (let li = 0; li < L.length; li++) {
      const g = gridOf(li, "start"), { vox, idx, Y0, NY, Ld } = g;
      const W_ = Ld.x1 - Ld.x0, D_ = 2 * geo.Z_HALF + 1;
      const inb = (x, y, z) => x >= Ld.x0 && x < Ld.x1 && Math.abs(z) <= geo.Z_HALF && y >= Y0 && y < Y0 + NY;
      const wet = new Map(); // spilled cell -> [where it left the still water]
      const q = [];
      for (let x = Ld.x0; x < Ld.x1; x++) for (let z = -geo.Z_HALF; z <= geo.Z_HALF; z++) for (let y = Y0; y < Y0 + NY; y++)
        if (vox[idx(x, y, z)] === 2) q.push([x, y, z, 7, null]);
      for (let h = 0; h < q.length && wet.size < 20000; h++) {
        const [x, y, z, k, from] = q[h];
        const down = inb(x, y - 1, z) ? vox[idx(x, y - 1, z)] : 1;
        const add = (nx, ny, nz, nk) => {
          const key = `${nx},${ny},${nz}`;
          if (!inb(nx, ny, nz) || vox[idx(nx, ny, nz)] !== 0 || wet.has(key)) return;
          const f = from ?? [x, y, z, nx, ny, nz];
          wet.set(key, f); q.push([nx, ny, nz, nk, f]);
        };
        if (down === 0) { add(x, y - 1, z, 7); continue; }
        if (k > 0) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) add(x + dx, y, z + dz, from ? k - 1 : 7);
      }
      if (!wet.size) continue;
      const hit = [];
      // the model is rough (BDS water finds its way round small things): an NPC or a camp counts as reached within 3 blocks, a
      // lever, button or plate within 1 (morozko: the model's water stopped 3 short of the NPC the game's water reached)
      const at = (what, x, y, z, r) => {
        x = Math.floor(x); z = Math.floor(z);
        for (let d = 0; d <= r; d++) for (let dx = -d; dx <= d; dx++) for (let dz = -d; dz <= d; dz++) for (const yy of [y, y + 1]) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== d) continue;
          const f = wet.get(`${x + dx},${yy},${z + dz}`);
          if (f) return hit.push([what, x, y, z, f, [x + dx, yy, z + dz]]);
        }
      };
      for (const [id, n] of Object.entries(NPCS)) if (n?.pos && landAt(n.pos.x) === li && String(n.type ?? "npc").replace(/^minecraft:/, "") !== "npc") at(`NPC ${id}`, n.pos.x, geo.ground(Math.floor(n.pos.x), Math.floor(n.pos.z)), n.pos.z, 3);
      CAMPS.forEach((c, i) => { if (c?.pos && landAt(c.pos.x) === li) at(`camp ${i}`, c.pos.x, geo.ground(Math.floor(c.pos.x), Math.floor(c.pos.z)), c.pos.z, 3); });
      for (const f of fixtures) if (/lever|_button|pressure_plate/.test(f.block ?? "") && landAt(f.x) === li) at(`fixture ${f.id}`, f.x, f.y, f.z, 1);
      for (const [what, x, y, z, f, w] of hit.slice(0, 4))
        E(`water runs out to ${what} at ${x} ${y} ${z} (it reaches ${w.join(" ")}): it leaves the still water at ${f[0]} ${f[1]} ${f[2]} into the air at ${f[3]} ${f[4]} ${f[5]}${lastWriteAt(f[3], f[4], f[5]) ? ` (cleared by the structure listed at x=${[...rec].reverse().find((r) => f[3] >= Math.min(r.a.x, r.b.x) && f[3] <= Math.max(r.a.x, r.b.x) && f[4] >= Math.min(r.a.y, r.b.y) && f[4] <= Math.max(r.a.y, r.b.y) && f[5] >= Math.min(r.a.z, r.b.z) && f[5] <= Math.max(r.a.z, r.b.z))?.sx})` : " (the bank is lower than the water: map.js)"} and spreads (BDS water flows up to 7 blocks over a floor and falls into any hole). Close that side with a solid block, keep clearings off the bank, or lower the water${what.startsWith("NPC") ? ` - or move the NPC (NPCS.${what.slice(4)}.pos) to dry ground away from it` : ""}`);
    }
  } catch (e) { W(`water spread check skipped: ${e.message}`); }

  // 2026-12-07 teremok: an NPC who gives a step can be walked up to from the camp in the world of that step. The
  // world's frog asked her riddle from inside the terem, behind the fence the right answer opens; the bot's `talk` is
  // a script event from anywhere, so the playthrough passed. 3D walk: NPCs stand in houses too.
  try {
    const camp = CAMPS?.[0]?.pos;
    const told = new Set();
    flatSteps.forEach(({ s, ci, si }, k) => {
      const n = s.type === "talk" && NPCS[s.npc]?.pos;
      if (!n || !camp) return;
      const li = landAt(n.x);
      if (li < 0 || landAt(camp.x) !== li) return;
      const before = flagsBefore(k), key = `${s.npc}|${[...before].sort().join(",")}`;
      if (told.has(key)) return;
      told.add(key);
      const W3 = walker3D(li, openWith(before), `talk-${key}`);
      const start = standNear(W3, Math.floor(camp.x), Math.floor(camp.z), Math.floor(camp.y ?? geo.ground(camp.x, camp.z) + 1));
      if (!start) return;
      const nx = Math.floor(n.x), ny = Math.floor(n.y), nz = Math.floor(n.z);
      const r3 = W3.flood3(start, (x, y, z) => Math.max(Math.abs(x - nx), Math.abs(z - nz)) <= 2 && Math.abs(y - ny) <= 2);
      if (!r3.end) E(`story.js step ${ci}.${si} (${s.short}): players can't walk up to ${s.npc} at ${nx} ${ny} ${nz} from the camp when the step starts (barriers open then: ${[...before].join(", ") || "none"}) - an NPC who gives a step stands where players can come within 2 blocks: not inside a closed building or behind the barrier the step itself opens (NPCS.${s.npc}.pos)`);
    });
  } catch (e) { W(`npc reach check skipped: ${e.message}`); }

  // 2026-12-07 teremok: opening a barrier leaves nothing hanging in the air. The twist (the terem falls) turned the
  // walls into air and left the roof floating, its "rubble" one block above the ground. Built blocks that stood on
  // something before a flag and stand on nothing after it (or appear in the air with it) fail. Solid = vox 1/3.
  try {
    const order = [...new Set(flatSteps.flatMap((x) => flagsOfStep(x.s)))];
    for (const b of Object.values(barriers)) if (b.openFlag && !order.includes(b.openFlag)) order.push(b.openFlag);
    const lands = new Set(Object.values(barriers).filter((b) => b.openFlag && b.boxes?.length).map((b) => landAt(b.boxes[0][0].x)).filter((li) => li >= 0));
    // built blocks the walking map counts as air (lanterns, buttons, carpets, torches) still hold what is built on
    // them: a lantern set into a post is no gap (blocks don't fall in Minecraft; this is about how it looks)
    const links = new Map();
    const linksOf = (g) => {
      if (links.has(g.Ld)) return links.get(g.Ld);
      const { idx, Y0, NY, Ld } = g, m = new Uint8Array(g.vox.length);
      for (const r of rec) {
        const id = bare(idOf(r.blk)), on = PASSABLE.test(id) && !/^(air|water|flowing_water)$/.test(id) ? 1 : 0;
        for (let x = Math.max(Math.min(r.a.x, r.b.x), Ld.x0); x <= Math.min(Math.max(r.a.x, r.b.x), Ld.x1 - 1); x++)
          for (let z = Math.max(Math.min(r.a.z, r.b.z), -geo.Z_HALF); z <= Math.min(Math.max(r.a.z, r.b.z), geo.Z_HALF); z++)
            for (let y = Math.max(Math.min(r.a.y, r.b.y), Y0); y <= Math.min(Math.max(r.a.y, r.b.y), Y0 + NY - 1); y++) m[idx(x, y, z)] = on;
      }
      for (const f of fixtures) { // levers, buttons, targets: the engine sets them at runtime, they are not in rec
        if (f.x >= Ld.x0 && f.x < Ld.x1 && Math.abs(f.z) <= geo.Z_HALF && f.y >= Y0 && f.y < Y0 + NY) m[idx(f.x, f.y, f.z)] = 1;
      }
      links.set(g.Ld, m);
      return m;
    };
    // faces and edges hold (a lintel that touches its posts along an edge rests on them); corners alone do not
    const NB18 = [];
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) for (const dz of [-1, 0, 1]) { const n = Math.abs(dx) + Math.abs(dy) + Math.abs(dz); if (n === 1 || n === 2) NB18.push([dx, dy, dz]); }
    const supported = (g) => {
      const { vox, idx, Y0, NY, Ld } = g, D_ = 2 * geo.Z_HALF + 1, link = linksOf(g);
      const solid = (v, j) => v === 1 || v === 3 || link[j] === 1;
      const mark = new Uint8Array(vox.length), q = [];
      for (let x = Ld.x0; x < Ld.x1; x++) for (let z = -geo.Z_HALF; z <= geo.Z_HALF; z++) { const i = idx(x, Y0, z); if (solid(vox[i], i)) { mark[i] = 1; q.push(i); } }
      while (q.length) {
        const i = q.pop(), y = i % NY, rest = (i - y) / NY, zi = rest % D_, xi = (rest - zi) / D_;
        for (const [dx, dy, dz] of NB18) {
          const nx = xi + dx, ny = y + dy, nz = zi + dz;
          if (nx < 0 || nx >= Ld.x1 - Ld.x0 || ny < 0 || ny >= NY || nz < 0 || nz >= D_) continue;
          const j = (nx * D_ + nz) * NY + ny;
          if (!mark[j] && solid(vox[j], j)) { mark[j] = 1; q.push(j); }
        }
      }
      return mark;
    };
    for (const li of lands) {
      let prev = gridOf(li, openWith(new Set()), "float0"), prevSup = supported(prev);
      for (let i = 0; i < order.length; i++) {
        if (!Object.values(barriers).some((b) => b.openFlag === order[i] && b.boxes?.length && landAt(b.boxes[0][0].x) === li)) continue;
        const g = gridOf(li, openWith(new Set(order.slice(0, i + 1))), `float${i + 1}`), sup = supported(g);
        const { vox, Y0, NY, Ld } = g, D_ = 2 * geo.Z_HALF + 1, hang = [];
        for (let j = 0; j < vox.length; j++) {
          if (!(vox[j] === 1 || vox[j] === 3) || sup[j]) continue;
          if ((prev.vox[j] === 1 || prev.vox[j] === 3) && !prevSup[j]) continue; // hung there before: not this flag's doing
          const y = j % NY, rest = (j - y) / NY, zi = rest % D_;
          hang.push([Ld.x0 + (rest - zi) / D_, Y0 + y, zi - geo.Z_HALF]);
        }
        if (hang.length >= 3) {
          const bb = [0, 1, 2].map((a) => [Math.min(...hang.map((h) => h[a])), Math.max(...hang.map((h) => h[a]))]);
          E(`structures.js: when flag "${order[i]}" opens its barriers, ${hang.length} built blocks hang in the air (x ${bb[0].join("..")}, y ${bb[1].join("..")}, z ${bb[2].join("..")}; e.g. ${hang[0].join(" ")}) - a roof or upper floor stays after its walls go, or rubble is put above the ground. Remove what stood on the walls with the same flag (barriers with openBlock: AIR) and put rubble on the ground (y = siteY)`);
        }
        prev = g; prevSup = sup;
      }
    }
  } catch (e) { W(`floating blocks check skipped: ${e.message}`); }

  // 2026-12-07 teremok: the riddle's right answer was green (§a), the wrong ones plain - the colour gave it away.
  const fmtOf = (t) => (String(t ?? "").match(/§[0-9a-fk-or]/gi) ?? []).join("");
  flatSteps.forEach(({ s, ci, si }) => {
    const cs = s.choices ?? [], wrong = cs.filter((o) => o.wrong), right = cs.filter((o) => !o.wrong);
    if (!wrong.length || !right.length) return;
    const wf = new Set(wrong.map((o) => fmtOf(o.button)));
    const odd = right.find((o) => !wf.has(fmtOf(o.button)));
    if (odd) E(`story.js step ${ci}.${si} (${s.short}): the right answer "${odd.button}" is formatted differently from the wrong ones (${[...wf].map((f) => f || "plain").join(", ")}) - its colour gives the answer away; format all answer buttons alike`);
  });

  // a building is left quickly: where a chapter ends inside a ready-made building, there is a short
  // way out once its barriers are open (walking back through the whole house is no ending)
  for (const [ci, ch] of (CHAPTERS ?? []).entries()) {
    const last = ch.steps?.at(-1);
    if (!last) continue;
    const pos = last.type === "talk" ? NPCS[last.npc]?.pos : last.type === "fight" ? (FIGHTS[last.fight]?.center && { x: FIGHTS[last.fight].center[0], z: FIGHTS[last.fight].center[1] }) : last.at && { x: last.at[0], z: last.at[1] };
    if (!pos) continue;
    const pb = prefabBoxes.find((b) => pos.x >= b.x0 && pos.x <= b.x1 && pos.z >= b.z0 && pos.z <= b.z1);
    if (!pb) continue;
    const li = landAt(pos.x);
    if (li < 0) continue;
    const W3 = walker3D(li, true), px = Math.round(pos.x), pz = Math.round(pos.z), py = Math.round(pos.y ?? pb.y0 + 2);
    let start;
    for (let d = 0; d <= 2 && !start; d++) for (let dx = -d; dx <= d && !start; dx++) for (let dz = -d; dz <= d && !start; dz++) { const ys = W3.spots(px + dx, pz + dz, py).filter((y) => Math.abs(y - py) <= 2); if (ys.length) start = [px + dx, ys[0], pz + dz]; }
    if (!start) continue;
    const r3 = W3.flood3(start, (x, y, z) => x < pb.x0 || x > pb.x1 || z < pb.z0 || z > pb.z1);
    const steps = r3.end ? r3.path.split(" -> ").length : Infinity;
    const len = r3.end ? [...r3.seen.keys()].length : 0;
    void len;
    if (!r3.end) E(`chapter ${ci} ends inside the building (step ${ci}.${ch.steps.length - 1}, at ${start.join(" ")}) with no way out even with every barrier open`);
    else {
      // path length: count the parent chain
      let n = 0;
      for (let k = r3.end.join(","); k; k = r3.seen.get(k)) n++;
      if (n > 40) W(`chapter ${ci} ends inside the building (step ${ci}.${ch.steps.length - 1}, at ${start.join(" ")}) and the way out is ${n} blocks long (via ${r3.path}) - players should not walk back through the house: open a short exit next to the last place (a barrier in the outer wall that the last step opens: step barrier, or a fight's win)`);
    }
    void steps;
  }

  // an arena is a closed ring: from its centre, with the barrier shut, nobody walks out - and nobody inside its walls
  // is farther from the centre than arena.r: during the fight combat.js pulls everyone farther than r back to the
  // entry every second (2026-12-07 teremok: center 4 blocks off the ring's middle - players in its north half were
  // teleported again and again). The world is the one of the fight's step: earlier flags open, the arena barrier shut.
  const tooFar = (id, f, cells) => {
    const r0 = f.arena.r ?? f.radius ?? 10;
    let worst;
    for (const [x, z] of cells) {
      const d = Math.hypot(x + 0.5 - f.center[0], z + 0.5 - f.center[1]);
      if (d > r0 + 1 && (!worst || d > worst[2])) worst = [x, z, d];
    }
    if (worst) E(`story.js FIGHTS.${id}: inside the arena's walls players can stand ${worst[2].toFixed(1)} blocks from its centre ${f.center.join(" ")} (at ${worst[0]} ${worst[1]}), but arena.r is ${r0} - during the fight everyone farther than r from the centre is teleported back to the entry, again and again. Put center in the middle of the ring (the x, z you gave ring()) and r = the ring's radius`);
  };
  for (const [id, f] of Object.entries(FIGHTS)) {
    if (!f.arena || !Array.isArray(f.center)) continue;
    const li = landAt(f.center[0]);
    if (li < 0) continue;
    const R = (f.arena.r ?? f.radius ?? 10) + 4;
    const k = flatSteps.findIndex((x) => x.s.type === "fight" && x.s.fight === id);
    const gate = barriers[f.arena.barrier];
    const atFight = k >= 0 ? openWith(flagsBefore(k), [gate]) : false;
    const okey = `arena-${id}`;
    if (inPrefab(f.center[0], f.center[1])) {
      const W3 = walker3D(li, atFight, okey), cx = Math.round(f.center[0]), cz = Math.round(f.center[1]);
      const gb = gate?.boxes?.[0];
      const gy = gb ? Math.min(gb[0].y, gb[1].y) : geo.ground(cx, cz);
      let start;
      for (let d = 0; d <= 3 && !start; d++) for (let dx = -d; dx <= d && !start; dx++) for (let dz = -d; dz <= d && !start; dz++) { const ys = W3.spots(cx + dx, cz + dz, gy).filter((y) => Math.abs(y - gy) <= 3); if (ys.length) start = [cx + dx, ys[0], cz + dz]; }
      if (!start) { E(`story.js FIGHTS.${id}: no place to stand near its centre ${cx} ${cz} at the height of ${f.arena.barrier} (y ${gy}) - is the centre inside a wall of the building?`); continue; }
      const r3 = W3.flood3(start, (x, y, z) => Math.hypot(x - f.center[0], z - f.center[1]) > R);
      if (r3.end) E(`story.js FIGHTS.${id}: the arena is open - with ${f.arena.barrier} shut, players walk from the centre (${start.join(" ")}) out to ${r3.end.join(" ")} inside the building (more than ${R} blocks away; via ${r3.path}). Use a room whose only opening the barrier closes (the card lists each room's openings)`);
      else tooFar(id, f, [...r3.seen.keys()].map((c) => { const [x, , z] = c.split(",").map(Number); return [x, z]; }));
      continue;
    }
    const g = gridOf(li, atFight, okey);
    const start = nearCell(g, f.center[0], f.center[1]);
    if (!start) continue;
    const far = (x, z) => Math.hypot(x - f.center[0], z - f.center[1]) > R;
    const r = flood(g, start, () => true, far);
    // where the way gets over or through the ring: the highest cell on it, and the cell it steps up from (2026-12-09 wordless
    // morozko: a road's andesite curb on both sides of a 3-high snow ring made steps over it; "walk out to 117 1" alone cost a
    // story attempt and a structures handoff their whole time)
    const over = (() => {
      if (!r.end) return "";
      const path = [];
      for (let k = r.end.join(","); k; k = r.seen.get(k)) path.push(k.split(",").map(Number));
      path.reverse();
      let top = -1;
      path.forEach(([x, z], i) => { if (top < 0 || g.at(x, z).h > g.at(...path[top]).h) top = i; });
      const [tx, tz] = path[top], th = g.at(tx, tz).h;
      const what = (x, z) => { const h = g.at(x, z).h, b = lastWriteAt(x, h, z); return `stands at y ${h + 1}, on ${(b ?? "the ground").replace("minecraft:", "")}`; };
      const prev = path[top - 1];
      if (!prev || th <= g.at(...prev).h) return ` - the way passes at ${tx} ${tz} (${what(tx, tz)}): no wall there`;
      return ` - the way climbs over at ${tx} ${tz} (${what(tx, tz)}) from ${prev.join(" ")} (${what(...prev)}): a step of 1 is climbed; raise the wall there or remove the block that makes the step`;
    })();
    if (r.end)
      E(`story.js FIGHTS.${id}: the arena is open - with ${f.arena.barrier} shut, players walk from the centre out to ${r.end.join(" ")} (more than ${R} blocks away)${over}. An arena is a ring of walls 2+ high with the barrier in its only gap - arena(cx, cz, r, { gap }) in build.js builds one that is closed on any ground (07); a fence line or posts in the open are an invisible wall`);
    else tooFar(id, f, [...r.seen.keys()].map((c) => c.split(",").map(Number)));
  }

  // a parkour course (M11): its stones can't be stepped onto from the ground, and if the story calls
  // it the only way, it can't be walked around
  CHAPTERS.forEach((ch, ci) =>
    ch.steps.forEach((s, si) => {
      if (!/^M11\b/.test(s.mechanic ?? "") || !Array.isArray(s.at)) return;
      const w = `story.js step ${ci}.${si} (${s.short})`;
      const li = landAt(s.at[0]);
      if (li < 0) return;
      const g = gridOf(li);
      // stones: built blocks to stand on, with water, a drop or nothing on 3 of 4 sides
      const cand = [];
      for (let x = s.at[0] - 30; x <= s.at[0] + 30; x++)
        for (let z = s.at[1] - 30; z <= s.at[1] + 30; z++) {
          const c = g.at(x, z);
          if (!c || c.wet || !c.built) continue;
          let low = 0;
          for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const n = g.at(x + dx, z + dz);
            if (!n || n.wet || n.h < c.h) low++;
          }
          if (low >= 3) cand.push([x, z]);
        }
      // the course: the biggest chain of stones at most 3 apart, nearest to at
      const chains = [];
      const left = new Set(cand.map((p) => p.join(",")));
      for (const p of cand) {
        if (!left.has(p.join(","))) continue;
        const chain = [];
        const q = [p];
        left.delete(p.join(","));
        while (q.length) {
          const [x, z] = q.pop();
          chain.push([x, z]);
          for (const k of [...left]) {
            const [kx, kz] = k.split(",").map(Number);
            if (Math.max(Math.abs(kx - x), Math.abs(kz - z)) <= 3) (left.delete(k), q.push([kx, kz]));
          }
        }
        chains.push(chain);
      }
      const near = (c) => Math.min(...c.map(([x, z]) => Math.hypot(x - s.at[0], z - s.at[1])));
      // the course over water first, then the one nearest to at, then the longest (2026-12-08 khavro split: three real stones over
      // the river at the step's place lost to a longer row of built posts at another place 23 blocks away, which then "cost nothing")
      const wetBy = (c) => c.some(([x, z]) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => g.at(x + dx, z + dz)?.wet)) ? 1 : 0;
      // ... but a row at the step's own place (within 12 of at) first: 2026-12-08 khavro 1607 had a wet row at the bridge 30
      // blocks away, which then failed "too high" while the step's stones at the ford were fine
      const here = (c) => (near(c) <= 12 ? 0 : 1);
      const stones = chains.filter((c) => c.length >= 3).sort((a, b) => here(a) - here(b) || wetBy(b) - wetBy(a) || Math.round(near(a) / 5) - Math.round(near(b) / 5) || b.length - a.length)[0];
      // no row at the step's place: say that, not what is wrong with a row somewhere else (2026-12-08 khavro 1607: the ford at
      // 92 -8 had no stones; lint judged posts at the bridge 30 blocks away, three agents tried to fix those and the run stopped)
      if (stones && near(stones) > 15) return E(`${w}: no stepping stones at the step's place - the nearest row of 3+ stones is at ${stones[0].join(" ")}, ${Math.round(near(stones))} blocks from at ${s.at.join(" ")}. Build the stones over the water at the step's place in structures.js (03 M11)`);
      if (!stones) return W(`${w}: found no row of 3+ stepping stones over water or a pit within 30 blocks of at ${s.at.join(" ")} - stones flush with the ground are a path, not parkour; M11 needs 8-15 jumps over water or a pit 2+ deep (03 M11)`);
      const xs = stones.map((p) => p[0]), zs = stones.map((p) => p[1]);
      const ax = Math.max(...xs) - Math.min(...xs) >= Math.max(...zs) - Math.min(...zs) ? 0 : 1;
      const lo = Math.min(...stones.map((p) => p[ax])), hi = Math.max(...stones.map((p) => p[ax]));
      const isStone = new Set(stones.map((p) => p.join(",")));
      const around = (r, keep) => {
        const out = new Map();
        for (const [x, z] of stones)
          for (let dx = -r; dx <= r; dx++)
            for (let dz = -r; dz <= r; dz++) {
              const k = `${x + dx},${z + dz}`, c = g.at(x + dx, z + dz);
              if (c && !isStone.has(k) && keep(c, x + dx, z + dz)) out.set(k, [x + dx, z + dz]);
            }
        return [...out.values()];
      };
      // the banks: natural ground (not built) near the two end stones; players start at their height
      const ends = stones.filter((p) => p[ax] <= lo + 1 || p[ax] >= hi - 1);
      const bankH = Math.max(...ends.flatMap(([x, z]) => {
        const hs = [];
        for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) { const c = g.at(x + dx, z + dz); if (c && !c.wet && !c.built && !isStone.has(`${x + dx},${z + dz}`)) hs.push(c.h); }
        return hs;
      }));
      if (!Number.isFinite(bankH)) return;
      const stoneH = Math.min(...stones.map((p) => g.at(...p).h));
      const notStone = (x, z) => !isStone.has(`${x},${z}`);
      // 0. players must be able to jump onto the course: an end stone at most 1 above its bank (2026-12-08 bremen: the stones
      //    stood 4 above the bank - structures.js took siteY() for the ground block - and the step failed 3 times)
      const endUp = [lo, hi].map((e) => {
        const es = stones.filter((p) => Math.abs(p[ax] - e) <= 1);
        const bh = Math.max(...es.flatMap(([x, z]) => {
          const hs = [];
          for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) { const c = g.at(x + dx, z + dz); if (c && !c.wet && !c.built && !isStone.has(`${x + dx},${z + dz}`)) hs.push(c.h); }
          return hs;
        }));
        return [Math.min(...es.map((p) => g.at(...p).h)) - bh, es[0]];
      }).filter(([d]) => Number.isFinite(d));
      if (endUp.length && endUp.every(([d]) => d > 1)) {
        const [d, at] = endUp.sort((a, b) => a[0] - b[0])[0];
        return E(`${w}: the stepping stones are too high to jump onto - the end stone at ${at.join(" ")} is ${d} blocks above the bank next to it, and a jump goes 1 block up at most. Lower them in structures.js (siteY() is the first air block, where players stand: a stone block at siteY() is 1 up) (03 M11)`);
      }
      // 1. a fall from the stones must cost something: from the dry ground between them (not at the
      //    ends), players must not walk back up to the banks' height - that is a walk beside the stones
      const gaps = around(1, (c, x, z) => !c.wet && c.h < stoneH && (ax === 0 ? x : z) > lo + 1 && (ax === 0 ? x : z) < hi - 1);
      const level = (x, z, c) => c.h >= bankH - 1 && Math.min(...stones.map(([sx, sz]) => Math.abs(sx - x) + Math.abs(sz - z))) >= 1;
      for (const s0 of gaps.slice(0, 40)) {
        const r = flood(g, s0, (x, z, c) => notStone(x, z) && !c.wet, (x, z) => level(x, z, g.at(x, z)));
        if (level(...s0, g.at(...s0)) || r.end) {
          // the pond autofix.mjs can put under the course (fixes.js POOLS): the stones' rectangle (2 wider across), water 2 deep
          // with its top 1 under the lowest stone; the columns of the stones and of other built blocks stay; earth rims the
          // water where the ground next to it is lower
          const cr = stones.map((p) => p[1 - ax]), A = [lo, hi], C = [Math.min(...cr) - 2, Math.max(...cr) + 2];
          const [x0, x1, z0, z1] = ax === 0 ? [...A, ...C] : [...C, ...A], top = stoneH - 1;
          const keep = [], rim = [];
          for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const c = g.at(x, z); if (!c || isStone.has(`${x},${z}`) || c.built) keep.push(`${x} ${z}`); }
          for (let x = x0 - 1; x <= x1 + 1; x++) for (let z = z0 - 1; z <= z1 + 1; z++) {
            if (x >= x0 && x <= x1 && z >= z0 && z <= z1) continue;
            const c = g.at(x, z); if (c && !c.wet && c.h < top) rim.push(`${x} ${z}`);
          }
          const pool = keep.length > (x1 - x0 + 1) * (z1 - z0 + 1) / 2 ? "" : ` [pool: ${x0} ${z0} ${x1} ${z1}, water top y ${top}; keep: ${keep.join(", ")}${rim.length ? `; rim: ${rim.join(", ")}` : ""}]`;
          return E(`${w}: a fall from the stepping stones costs nothing - the ground under them (${s0.join(" ")}) is dry and players walk on${r.end ? ` (back up at ${r.end.join(" ")})` : ""}. M11 needs the stones over water or over a pit 2+ deep that has no way out (03 M11)${pool}`);
        }
      }
      // 2. a swimmer who falls in should not reach the far end of the course
      const wet = around(1, (c) => c.wet);
      const beyond = (x, z) => (ax === 0 ? x : z) > hi + 1 && !g.at(x, z).wet && g.at(x, z).h >= bankH - 1;
      if (wet.length) {
        const r = flood(g, wet[0], notStone, beyond);
        if (r.end) W(`${w}: a player who falls into the water can swim on to the far end (${r.end.join(" ")}) - fine if the checkpoints count only in order; otherwise wall the water in or make the far bank 2+ above it (03 M11)`);
      }
      // 3. if the story says the stones are the only way, there is no dry way round
      const onlyWay = /(только|единствен|иначе не|не пройти|мост (смыло|снесло|упал|сломан)|only way|the only|bridge (is )?(gone|washed|fell|broken|down))/i.test([s.text, ch.twist].join(" "));
      const startBank = around(3, (c, x, z) => !c.wet && !c.built && c.h >= bankH - 1 && (ax === 0 ? x : z) < lo)[0];
      if (onlyWay && startBank) {
        const r = flood(g, startBank, (x, z, c) => notStone(x, z) && !c.wet, beyond);
        if (r.end) W(`${w}: the text says the stones are the only way, but players walk round on dry ground from ${startBank.join(" ")} to ${r.end.join(" ")} - let the water or pit span the land between walls, or change the text`);
      }
    })
  );

  // ── v3.3: a text that promises a door or gate needs a real barrier ─────────
  const PROMISE = /(ворот|калитк|двер|решётк|решетк|завал|клетк|засов)[а-яё]*[^.!?]{0,40}?(откро|закро|открыва|закрыва|поднимут|опуст|захлоп)|(откро|закро|открыва|закрыва|поднимут|опуст|захлоп)[а-яё]*[^.!?]{0,30}?(ворот|калитк|двер|решётк|решетк|завал|клетк|засов)/i;
  const barrierInLand = (li) => Object.values(barriers).some((b) => b.boxes?.length && landAt(b.boxes[0][0].x) === li);
  CHAPTERS.forEach((ch, ci) =>
    ch.steps.forEach((s, si) => {
      const texts = [s.text, s.short, TALK[s.npc]?.[`${ci}.${si}`]?.text, ...(s.choices ?? []).map((c) => c.after)].filter((t) => typeof t === "string");
      if (!texts.some((t) => PROMISE.test(t.replace(/§./g, "")))) return;
      if (s.gate !== undefined || s.barrier || (s.flag && Object.values(barriers).some((b) => b.openFlag === s.flag)) || (s.type === "fight" && FIGHTS[s.fight]?.arena) || barrierInLand(ch.land)) return;
      W(`story.js step ${ci}.${si} (${s.short}): the text says a door, gate or cage opens or closes, but there is no barrier in land ${ch.land} - add one to BARRIERS (barrier(...) with openFlag), or change the text`);
    })
  );

  // ── v3.3: riddles (M6) are not answered by the text or by the story's names ─
  const norm = (t) => String(t ?? "").replace(/§./g, "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9 ]+/g, " ");
  const STOP = new Set(["через", "чтобы", "этот", "свою", "свой", "твой", "мой", "его", "она", "они", "мне", "тебе", "все", "всё", "так", "только", "очень", "нет", "да", "не", "на", "по", "в", "и", "я", "ты", "мы"]);
  const stem = (w) => w.slice(0, Math.max(3, Math.min(w.length, w.length > 5 ? w.length - 2 : w.length - 1)));
  const words = (t) => norm(t).split(/\s+/).filter((x) => x.length >= 3 && !STOP.has(x));
  const names = new Set([...Object.values(NPCS).flatMap((n) => words(n.name)), ...words(WORLD?.title)].map(stem));
  const answers = new Map();
  // the template's sample riddle: copied answers are the most common repeat (rule 4)
  const tplStory = join(refDir, "../../../tools/worldkit/template/scripts/story.js");
  const tplAnswers = new Set(existsSync(tplStory) ? [...readFileSync(tplStory, "utf8").matchAll(/\{ button: "([^"]+)"(?!, wrong)/g)].map((m) => norm(m[1]).trim()) : []);
  CHAPTERS.forEach((ch, ci) =>
    ch.steps.forEach((s, si) => {
      if (s.type !== "talk" || !Array.isArray(s.choices)) return;
      const w = `story.js step ${ci}.${si} (${s.short})`;
      const right = s.choices.filter((c) => !c.wrong), wrongs = s.choices.filter((c) => c.wrong);
      if (!wrongs.length) {
        if (!s.choices.some((c) => c.flag)) W(`${w}: a choice where every button just continues is not a decision - give the options consequences (flag: another path, a reward, a fight) or make it a plain talk (02 §6)`);
        return;
      }
      const question = norm([s.text, s.short, TALK[s.npc]?.[`${ci}.${si}`]?.text].join(" "));
      const chapter = norm(ch.steps.map((t) => t.text).join(" ") + " " + Object.values(TALK).flatMap((lines) => Object.entries(lines).filter(([k]) => k.startsWith(`${ci}.`)).map(([, v]) => v?.text)).join(" "));
      const wrongWords = new Set(wrongs.flatMap((c) => words(c.button)).map(stem));
      const npcWords = new Set(words(NPCS[s.npc]?.name).map(stem));
      for (const c of right) {
        const ws = words(c.button).filter((x) => !wrongWords.has(stem(x)) && !npcWords.has(stem(x)));
        const inQ = ws.find((x) => new RegExp(`(^|\\s)${stem(x)}`).test(question));
        const inCh = !inQ && ws.find((x) => new RegExp(`(^|\\s)${stem(x)}`).test(chapter));
        if (inQ) E(`${w}: the right answer "${c.button}" is in the question itself ("${inQ}") - a riddle whose text names the answer is not a riddle (02 §6)`);
        else if (inCh) W(`${w}: the right answer "${c.button}" is in this chapter's texts ("${inCh}") - players read it before the riddle`);
        const core = norm(c.button).split(/\s+/).filter((x) => x.length >= 3 && !STOP.has(x));
        if (core.length && core.every((x) => names.has(stem(x)))) E(`${w}: the right answer "${c.button}" is a name from the story (an NPC or the world title) - everyone knows it without thinking. Use a real riddle with an answer outside the story (02 §6)`);
        const key = norm(c.button).trim();
        if (tplAnswers.has(key)) W(`${w}: the answer "${c.button}" is the template's sample riddle - write your own (02 §6 Riddles, rule 4)`);
        if (answers.has(key)) W(`${w}: the answer "${c.button}" is used again (also step ${answers.get(key)}) - one riddle, one answer`);
        else answers.set(key, `${ci}.${si}`);
      }
    })
  );

  // ── more design checks ─────────────────────────────────────────────────────
  // every flag step names its mechanic; the same mechanic in neighbouring chapters needs a twist
  // M1-M36 (03; 2026-12-08: M31-M36 were added to the catalog and planlint but not here - every wordless step failed "needs mechanic")
  const MECH_OK = /^(M([1-9]|[12]\d|3[0-6])|custom: .{4,})$/;
  const planMech = (st) => (PLANJ?.steps ?? []).find((p) => p.flag && p.flag === st.flag)?.mechanic;
  const mechOf = (st) => (st.type === "fight" ? "M4" : st.type === "talk" && st.choices ? (st.choices.some((c) => c.wrong) ? "M6" : "M18") : st.mechanic);
  CHAPTERS.forEach((ch, ci) =>
    ch.steps.forEach((st, si) => {
      if (st.type === "flag" && !MECH_OK.test(st.mechanic ?? "")) E(`story.js step ${ci}.${si} (${st.short}): ${st.mechanic ? `mechanic "${st.mechanic}" is not in the catalog M1-M36 - ` : "needs "}mechanic: "M<n>" from the catalog (lookup.mjs recipe list) or "custom: <what players do>"${planMech(st) ? ` - the plan's step with flag "${st.flag}" is ${planMech(st)}: write mechanic: "${planMech(st)}"` : ""}`);
    })
  );
  const used = CHAPTERS.map((ch) => new Set(ch.steps.map(mechOf).filter((m) => m && m !== "M4")));
  for (let i = 1; i < used.length; i++)
    for (const m of used[i]) if (used[i - 1].has(m)) W(`story.js: ${m} is used in chapter ${i - 1} and again in chapter ${i} - teach, test, twist: the second time needs something new (a twist in the mechanic), or pick another mechanic`);
  const count = {};
  for (const set of used) for (const m of set) count[m] = (count[m] ?? 0) + 1;
  for (const [m, n] of Object.entries(count)) if (n >= 3) W(`story.js: ${m} is used in ${n} chapters - vary the mechanics (02 §3)`);
  // a bow without Infinity runs out of arrows (the camps hand back one arrow at a time)
  const bow = (story.KIT?.items ?? []).find((it) => bare(it.id) === "bow");
  if (bow && !(bow.ench ?? []).some(([e]) => /infinity/.test(e))) W(`story.js KIT: the bow has no ["infinity", 1] - players run out of arrows (Adventure mode: no crafting)`);
  // lands flattened to make geocheck pass lose their look
  for (const l of L) {
    const own = typeof l.height === "function" || JSON.stringify(l.hills) !== JSON.stringify(styles.STYLES[l.style ?? "meadow"]?.hills);
    if (!own) continue;
    const hs = [];
    for (let x = l.x0 + 4; x < l.x1 - 4; x += 9) for (let z = -48; z <= 48; z += 12) hs.push(geo.column(x, z).h);
    if (Math.max(...hs) - Math.min(...hs) <= 1) W(`map.js land ${l.id} is flat - give it hills (a style's own hills or hills: [3, 5, 40]); fix steep roads with STAIRS, sites or a gentler route, not by flattening the land`);
  }

  // items
  const KIT = story.KIT ?? {};
  for (const [, s] of KIT.armor ?? []) itemErr(s, "story.js KIT armor");
  for (const s of KIT.items ?? []) itemErr(s, "story.js KIT");
  for (const [k, r] of Object.entries(REWARDS)) {
    for (const [, s] of r.armor ?? []) itemErr(s, `story.js REWARDS.${k}`);
    for (const s of r.items ?? []) itemErr(s, `story.js REWARDS.${k}`);
  }
  if (story.JOURNAL) itemErr(story.JOURNAL, "story.js JOURNAL");

  // dialogue keys
  for (const [npc, lines] of Object.entries(TALK)) {
    if (!NPCS[npc]) W(`story.js TALK.${npc}: there is no NPC "${npc}"`);
    for (const k of Object.keys(lines)) if (k !== "*" && k !== "done" && !/^\d+\.\*$/.test(k) && !stepKeys.has(k)) W(`story.js TALK.${npc}["${k}"]: no step ${k} (keys: "<chapter>.<step>", "<chapter>.*", "*", "done")`);
  }

  // every "minecraft:..." in content files is a real block, item or entity
  if (ref)
    for (const f of ["map.js", "structures.js", "story.js", "mechanics.js", ...splitFiles]) {
      const code = (src[f] ?? "").replace(/spawnParticle\(\s*"minecraft:[^"]+"/g, "");
      for (const m of code.matchAll(/"minecraft:([a-z0-9_.]+)"/g)) {
        const id = `minecraft:${m[1]}`;
        if (ref.blocks.has(id) || ref.items.has(id) || ref.entities.has(id) || id.endsWith("_feature") || /^minecraft:(overworld|nether|the_end)$/.test(id)) continue;
        const s = suggest(id, new Set([...ref.blocks.keys(), ...ref.items]));
        E(`${f}: "${id}" is not a block, item or entity${s.length ? ` - did you mean ${s.join(", ")}?` : ""}`);
      }
    }

  // ── M27 switch paths: solve every layout (switchcheck.mjs) ───────────────
  const switchNotes = [];
  for (const sp of switchPathsOf(barriers)) {
    const r = checkSwitchPath(sp.stones, sp);
    for (const e of r.errors) E(`structures.js switch path "${sp.id}": ${e} (03 M27; node tools/worldkit/switchcheck.mjs prints the layout's solution)`);
    for (const w of r.warnings) W(`structures.js switch path "${sp.id}": ${w}`);
    if (r.solution) switchNotes.push(`switch path "${sp.id}": ${r.stones} stones, ${r.groups} groups, ${r.maxOn} up at most - ${r.notes[0]}`);
  }

  inspect?.({ geo, rec, st, story, gridOf, flood, nearCell, lastWriteAt, idOf, bare, walker3D, prefabBoxes });
  return finish();
  function finish() {
    // blocking problems first: the cap must not hide one behind quality lines (quality.mjs)
    const uniq = [...new Set(errs)].sort((a, b) => isQuality(a) - isQuality(b));
    // WORLDKIT_MAX_PROBLEMS: the staged builder wants every line (2026-12-07 sadko: 57 lines, 40 of them "no HANDLERS" the
    // structures gate skips; the agent saw only "... and 17 more" and the stage could not pass)
    const cap = +process.env.WORLDKIT_MAX_PROBLEMS || 40;
    for (const m of uniq.slice(0, cap)) fail(m);
    if (uniq.length > cap) fail(`... and ${uniq.length - cap} more content problems`);
    if (!uniq.length) ok(`content: map, ${(st.STRUCTURES ?? []).length} structures (${rec.length} block writes), ${fixtures.length} fixtures, ${markers.length} markers, ${CHAPTERS?.length} chapters, ${SIDE.length} side quests - links and ids ok`);
    if (playtime) console.log(`note estimated playing time ${playtime}`);
    for (const n of switchNotes) console.log(`note ${n}`);
  }
}
