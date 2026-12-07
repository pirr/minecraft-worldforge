// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Builds the landscape once (terrain, plants, gates, your STRUCTURES), and owns every block that
// changes during play (gates, your BARRIERS, MARKERS and FIXTURES), so a reset can restore them.
import { world, BlockPermutation } from "@minecraft/server";
import * as geo from "./geo.js";
import * as S from "./structures.js";
import { setWriter, mc, P, box, at, lantern } from "./build.js";
import { log, sleep, ow, fill, setBlock, runJobAsync, loadArea, unloadArea } from "./util.js";

export const GEN_VERSION = 1;
const { G, rnd } = geo;

// ── Block writer (build.js helpers write through it) ────────────────────────
const perms = new Map();
function toBlock(b) {
  if (typeof b === "string") return mc(b);
  if (b && typeof b.id === "string") {
    const k = b.id + JSON.stringify(b.states ?? {});
    let p = perms.get(k);
    if (!p) {
      p = BlockPermutation.resolve(b.id, b.states);
      perms.set(k, p);
    }
    return p;
  }
  return b;
}
// A block outside the loaded slice is silently lost, so count and log every miss.
let missed = 0;
const put = (p, b) => {
  if (setBlock(p, toBlock(b))) return true;
  if (missed++ < 20) log(`gen: block at ${p.x} ${p.y} ${p.z} NOT placed (outside the loaded slice?)`);
  return false;
};
setWriter({ fill: (a, b, block) => fill(a, b, toBlock(block)), set: put });

// ── Feature probing (tree names differ between versions) ────────────────────
const FEATURE_CANDIDATES = [
  "oak_tree_feature", "fancy_oak_tree_feature", "birch_tree_feature", "tall_birch_tree_feature", "super_birch_tree_feature",
  "roofed_tree_feature", "dark_oak_tree_feature", "spruce_tree_feature", "pine_tree_feature", "mega_spruce_tree_feature",
  "mega_pine_tree_feature", "swamp_tree_feature", "swamp_oak_tree_feature", "mangrove_tree_feature", "azalea_tree_feature",
  "cherry_tree_feature", "pale_oak_tree_feature", "huge_red_mushroom_feature", "huge_brown_mushroom_feature",
  "oak_tree_with_vines_feature", "jungle_tree_feature", "acacia_tree_feature",
].map(mc);
let features = new Set();
async function probeFeatures() {
  const saved = world.getDynamicProperty("tpl:features");
  if (typeof saved === "string") {
    features = new Set(JSON.parse(saved));
    return;
  }
  // one test spot per candidate on a 5-wide grid, far from the map
  const spot = (i) => ({ x: -320 + (i % 5) * 16, z: -320 + Math.floor(i / 5) * 16 });
  await loadArea("tpl_probe", { x: -336, z: -336 }, { x: -320 + 5 * 16, z: -320 + 5 * 16 });
  const ok = [];
  FEATURE_CANDIDATES.forEach((name, i) => {
    const { x, z } = spot(i);
    try {
      fill({ x: x - 3, y: G - 2, z: z - 3 }, { x: x + 3, y: G, z: z + 3 }, "minecraft:grass_block");
      if (ow().placeFeature(name, { x, y: G + 1, z }, false)) ok.push(name);
    } catch {}
  });
  await sleep(5);
  for (let i = 0; i < FEATURE_CANDIDATES.length; i++) {
    const { x, z } = spot(i);
    fill({ x: x - 7, y: G + 1, z: z - 7 }, { x: x + 7, y: G + 31, z: z + 7 }, "minecraft:air");
  }
  await unloadArea("tpl_probe");
  features = new Set(ok);
  world.setDynamicProperty("tpl:features", JSON.stringify(ok));
  log(`tree features available: ${ok.map((n) => n.slice(10)).join(", ") || "none"}`);
}

// ── Terrain ─────────────────────────────────────────────────────────────────
const pickR = (v, x, z, seed) => (Array.isArray(v) ? v[Math.floor(rnd(x, z, seed) * v.length)] : v);
function pickPatch(v, x, z) {
  if (!Array.isArray(v)) return v;
  const n = Math.max(0, Math.min(0.999, (geo.fbm(x / 9, z / 9, 21) - 0.3) / 0.4));
  return v[Math.floor(n * v.length)];
}
function materials(c, x, z) {
  const L = geo.LANDS[c.land] ?? geo.LANDS[0];
  const r = rnd(x, z, 5);
  if (c.kind === "wall" || c.kind === "ridge") {
    const sub = r < 0.25 ? "minecraft:andesite" : r < 0.35 ? "minecraft:tuff" : "minecraft:stone";
    return { deep: "minecraft:stone", sub, top: mc(pickR(L.ridgeTop, x, z, 6)) };
  }
  if (c.kind === "bridge") {
    const lava = c.fluid === "lava";
    return { deep: "minecraft:stone", sub: "minecraft:stone", top: mc(lava ? "polished_blackstone_bricks" : L.bridge), rail: mc(lava ? "polished_blackstone_brick_wall" : L.rail), bed: mc(lava ? "blackstone" : "gravel") };
  }
  let top = pickPatch(L.top, x, z);
  if (c.path) top = pickR(L.path, x, z, 7);
  else if (c.fluid === "water") top = pickR(L.wet, x, z, 8);
  else if (c.fluid === "lava") top = "blackstone";
  return { deep: "minecraft:stone", sub: mc(L.sub), top: mc(top) };
}

function genColumn(x, z) {
  const c = geo.column(x, z);
  const m = materials(c, x, z);
  if (c.kind === "bridge") {
    const bed = G + c.bed;
    const deck = G + c.h;
    fill({ x, y: G - 2, z }, { x, y: bed - 1, z }, m.deep);
    setBlock({ x, y: bed, z }, m.bed);
    fill({ x, y: bed + 1, z }, { x, y: Math.max(G, deck + 6), z }, "minecraft:air");
    fill({ x, y: bed + 1, z }, { x, y: G + c.fluidTop, z }, c.fluid === "lava" ? "minecraft:lava" : "minecraft:water");
    setBlock({ x, y: deck, z }, m.top);
    if (c.edge) setBlock({ x, y: deck + 1, z }, m.rail);
    return;
  }
  const top = G + c.h;
  const bottom = G - 2;
  if (c.h >= 0) {
    if (top - 4 >= bottom) fill({ x, y: bottom, z }, { x, y: top - 4, z }, m.deep);
    const s0 = Math.max(bottom, top - 3);
    if (top - 1 >= s0) fill({ x, y: s0, z }, { x, y: top - 1, z }, m.sub);
    setBlock({ x, y: top, z }, m.top);
  } else {
    fill({ x, y: top + 1, z }, { x, y: G, z }, "minecraft:air");
    fill({ x, y: Math.max(-64, top - 3), z }, { x, y: top - 1, z }, m.sub);
    setBlock({ x, y: top, z }, m.top);
  }
  if (c.fluid) fill({ x, y: top + 1, z }, { x, y: G + c.fluidTop, z }, c.fluid === "lava" ? "minecraft:lava" : "minecraft:water");
  if (c.kind === "ridge" && c.tunnel) carveTunnel(x, z, c);
}
function carveTunnel(x, z, c) {
  fill({ x, y: G + c.floor + 1, z }, { x, y: G + c.floor + 5, z }, "minecraft:air");
  fill({ x, y: G + c.floor - 3, z }, { x, y: G + c.floor - 1, z }, "minecraft:stone");
  setBlock({ x, y: G + c.floor, z }, "minecraft:stone_bricks");
}

// ── Plants & trees ──────────────────────────────────────────────────────────
function nearPath(x, z, r) {
  for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (geo.isPath(x + dx, z + dz)) return true;
  return false;
}
function simpleTree(x, y, z, kind) {
  if (kind === "none") return;
  if (kind === "dead") {
    const h = 3 + Math.floor(rnd(x, z, 8) * 4);
    box(x, y, z, x, y + h, z, P("dark_oak_log", { pillar_axis: "y" }));
    if (h > 4) at(x + 1, y + h - 1, z, P("dark_oak_log", { pillar_axis: "x" }));
    if (h > 5) at(x, y + h - 2, z - 1, P("dark_oak_log", { pillar_axis: "z" }));
    return;
  }
  const wood = { spruce: "spruce", birch: "birch" }[kind] ?? "oak";
  const h = 4 + Math.floor(rnd(x, z, 8) * 3);
  for (let dy = h - 2; dy <= h + 1; dy++) {
    const r = dy > h ? 1 : 2;
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (Math.abs(dx) + Math.abs(dz) <= r + 1) at(x + dx, y + dy, z + dz, P(`${wood}_leaves`, { persistent_bit: true }));
  }
  box(x, y, z, x, y + h - 1, z, P(`${wood}_log`, { pillar_axis: "y" }));
}
function plantTree(L, x, y, z) {
  const opts = (L.trees ?? []).map(mc).filter((n) => features.has(n));
  if (opts.length) {
    const name = opts[Math.floor(rnd(x, z, 9) * opts.length)];
    try {
      if (ow().placeFeature(name, { x, y, z }, false)) return;
    } catch {}
  }
  simpleTree(x, y, z, L.treeFallback);
}
function decorColumn(x, z) {
  const c = geo.column(x, z);
  if (c.kind !== "land" || c.path) return;
  const L = geo.LANDS[c.land];
  const r = rnd(x, z, 31);
  if (c.fluid === "water") {
    if (r < L.lily && c.fluidTop - c.h <= 2) setBlock({ x, y: G + c.fluidTop + 1, z }, "minecraft:waterlily");
    return;
  }
  if (c.fluid) return;
  const y = G + c.h + 1;
  if (ow().getBlock({ x, y, z })?.typeId !== "minecraft:air") return;
  let acc = 0;
  for (const [block, chance] of L.plants ?? []) {
    acc += chance;
    if (r < acc) {
      setBlock({ x, y, z }, mc(block));
      return;
    }
  }
}
function* decorSlice(x0, x1) {
  for (let x = x0; x < x1; x++) {
    for (let z = -geo.WALL_Z; z <= geo.WALL_Z; z++) decorColumn(x, z);
    yield;
  }
  for (const L of geo.LANDS) {
    const g = L.treeGrid;
    if (!(L.treeChance > 0)) continue;
    for (let gx = Math.max(L.x0, x0 - (x0 % g)); gx < Math.min(L.x1, x1); gx += g) {
      for (let gz = -geo.Z_HALF; gz <= geo.Z_HALF; gz += g) {
        if (rnd(gx, gz, 41) > L.treeChance) continue;
        const x = gx + Math.floor(rnd(gx, gz, 42) * (g - 2)) + 1;
        const z = gz + Math.floor(rnd(gx, gz, 43) * (g - 2)) + 1;
        if (x < x0 || x >= x1 || x < L.x0 + 3 || x >= L.x1 - 3 || Math.abs(z) > geo.Z_HALF - 2) continue;
        const c = geo.column(x, z);
        if (c.kind !== "land" || c.fluid || c.path || nearPath(x, z, 2) || geo.nearSite(x, z, 3)) continue;
        if (geo.column(x + 2, z).fluid || geo.column(x - 2, z).fluid || geo.column(x, z + 2).fluid || geo.column(x, z - 2).fluid) continue;
        plantTree(L, x, G + c.h + 1, z);
      }
      yield;
    }
  }
}

// ── Gates between lands ─────────────────────────────────────────────────────
// The tunnel floor climbs or drops between two lands, so each arch and the gate sit on the floor
// right where they stand.
const archY = (r, x) => G + geo.column(x < r.x0 ? r.x0 : r.x1 - 1, 0).floor + 1;
function archAt(x, y) {
  for (const z of [-3, 3]) box(x, Math.min(y, G + geo.column(x, z).h + 1), z, x, y + 5, z, "minecraft:stone_bricks");
  box(x, y + 5, -3, x, y + 5, 3, "minecraft:stone_bricks");
  at(x, y + 4, -2, lantern(true));
  at(x, y + 4, 2, lantern(true));
}
function gateArch(r) {
  for (const x of [r.x0 - 1, r.x1]) archAt(x, archY(r, x));
}

// ── Blocks that change during play (restored on reset) ──────────────────────
// Barriers: closed = filled with `block`, open = air (or `openBlock`). gate<i> closes ridge i.
export const BARRIERS = (() => {
  const out = {};
  geo.RIDGES.forEach((r, i) => {
    const x = r.x0 + Math.floor((r.x1 - r.x0) / 2);
    const y = G + geo.column(x, 0).floor + 1;
    out[`gate${i}`] = { boxes: [[{ x, y, z: -geo.GATE_HALF }, { x, y: y + 4, z: geo.GATE_HALF }]], block: mc(geo.LANDS[i].gate), closed: true, gate: i };
  });
  for (const [id, b] of Object.entries(S.BARRIERS ?? {})) out[id] = { closed: true, ...b, block: mc(b.block), ...(b.openBlock ? { openBlock: mc(b.openBlock) } : {}) };
  return out;
})();
export const FIXTURES = (S.FIXTURES ?? []).map((f) => ({ ...f, block: mc(f.block) }));
export const MARKERS = (S.MARKERS ?? []).map((m) => ({ ...m, block: mc(m.block), y: m.y ?? geo.ground(m.x, m.z) }));
const fixtureBlock = (f) => toBlock(f.states ? P(f.block, f.states) : f.block);

/** Returns false if the blocks could not be changed (their chunk is not ticking: nobody is near). */
export function setBarrier(id, closed) {
  const b = BARRIERS[id];
  const open = b.openBlock ?? "minecraft:air";
  try {
    for (const [a, c] of b.boxes) {
      if (closed) fill(a, c, b.block, b.onlyAir ? { blockFilter: { includeTypes: [open] } } : undefined);
      else fill(a, c, open, b.onlyAir ? { blockFilter: { includeTypes: [b.block] } } : undefined);
    }
    return true;
  } catch {
    return false;
  }
}
/** Opens a barrier row by row from the top (it sinks). False if a row failed. */
export async function openBarrierAnimated(id) {
  const b = BARRIERS[id];
  const open = b.openBlock ?? "minecraft:air";
  let ok = true;
  for (const [a, c] of b.boxes) {
    for (let y = Math.max(a.y, c.y); y >= Math.min(a.y, c.y); y--) {
      try {
        fill({ x: a.x, y, z: a.z }, { x: c.x, y, z: c.z }, open, b.onlyAir ? { blockFilter: { includeTypes: [b.block] } } : undefined);
      } catch {
        ok = false;
      }
      await sleep(6);
    }
  }
  return ok;
}
export function setMarker(m, present) {
  return setBlock(m, present ? m.block : "minecraft:air");
}
/** Puts every changing block with x0 <= x < x1 back to its starting state. */
export function restoreDynamic(x0 = -Infinity, x1 = Infinity) {
  const inside = (x) => x >= x0 && x < x1;
  for (const id in BARRIERS) if (inside(BARRIERS[id].boxes[0][0].x)) setBarrier(id, BARRIERS[id].closed);
  for (const m of MARKERS) if (inside(m.x) && !setMarker(m, true)) log(`marker ${m.id} at ${m.x} ${m.y} ${m.z}: NOT placed`);
  for (const f of FIXTURES) if (inside(f.x) && !setBlock(f, fixtureBlock(f))) log(`fixture ${f.id} at ${f.x} ${f.y} ${f.z}: NOT placed`);
}

// ── Repairs of worlds that are already played (structures.js REPAIRS) ──────
// REPAIRS = [{ v: 1, x0, x1, fn }]: fn runs once, with x0..x1 loaded, in order of v.
export async function repairWorld() {
  const list = [...(S.REPAIRS ?? [])].sort((a, b) => a.v - b.v);
  let done = Number(world.getDynamicProperty("tpl:repair") ?? 0);
  for (const r of list) {
    if (r.v <= done) continue;
    const area = `tpl_fix_${r.v}`;
    const ok = await loadArea(area, { x: r.x0 - 4, z: -geo.WALL_Z }, { x: r.x1 + 4, z: geo.WALL_Z }, 60);
    try {
      if (!ok) return; // try again on the next start
      r.fn();
      log(`repair ${r.v} done`);
    } catch (e) {
      log(`repair ${r.v} failed: ${e}`);
      return;
    } finally {
      await unloadArea(area);
    }
    done = r.v;
    world.setDynamicProperty("tpl:repair", done);
  }
}
const latestRepair = () => Math.max(0, ...(S.REPAIRS ?? []).map((r) => r.v));

// ── Driver ──────────────────────────────────────────────────────────────────
export const SLICE = 48;
const slices = () => {
  const out = [];
  for (let x = geo.GEN_X0; x < geo.GEN_X1; x += SLICE) out.push([x, Math.min(geo.GEN_X1, x + SLICE)]);
  return out;
};
const ALL_STRUCTURES = () => [...(S.STRUCTURES ?? []), ...geo.RIDGES.map((r) => [r.x0, () => gateArch(r)])];

export const isBuilt = () => world.getDynamicProperty("tpl:gen") === GEN_VERSION;
let progress = "";
export const genProgress = () => progress;

export async function generateWorld() {
  if (isBuilt()) return;
  log("generating the world - this takes a few minutes");
  await probeFeatures();
  const list = slices();
  const passes = [
    ["terrain", (x0, x1) => (function* () {
      for (let x = x0; x < x1; x++) {
        for (let z = -geo.WALL_Z; z <= geo.WALL_Z; z++) genColumn(x, z);
        yield;
      }
    })()],
    ["plants", (x0, x1) => decorSlice(x0, x1)],
    ["buildings", (x0, x1) => (function* () {
      for (const [sx, fn] of ALL_STRUCTURES()) {
        if (sx < x0 || sx >= x1) continue;
        try {
          fn();
        } catch (e) {
          log(`structure at x=${sx} failed: ${e}\n${e?.stack}`);
        }
        yield;
      }
    })()],
  ];
  for (let p = 0; p < passes.length; p++) {
    const [name, job] = passes[p];
    if (name === "buildings") await placePrefabs();
    for (let i = 0; i < list.length; i++) {
      const key = `tpl:g${p}:${i}`;
      if (world.getDynamicProperty(key) === GEN_VERSION) continue;
      const [x0, x1] = list[i];
      progress = `${name} ${i + 1}/${list.length}`;
      const margin = p === 0 ? 0 : 24;
      const area = `tpl_gen_${p}_${i}`;
      await loadArea(area, { x: x0 - margin, z: -geo.WALL_Z }, { x: x1 - 1 + margin, z: geo.WALL_Z });
      await runJobAsync(job(x0, x1));
      await unloadArea(area);
      world.setDynamicProperty(key, GEN_VERSION);
      log(`world: ${progress} done`);
    }
  }
  // changing blocks in their start state (gates closed, markers and fixtures placed...)
  await withWholeWorld((x0, x1) => restoreDynamic(x0, x1));
  world.setDynamicProperty("tpl:repair", latestRepair()); // a new world needs none of the repairs
  world.setDynamicProperty("tpl:gen", GEN_VERSION);
  progress = "done";
  log(`world generation finished${missed ? ` - ${missed} block(s) NOT placed, see the "NOT placed" lines` : ""}`);
}

/** Ready-made buildings (structures.js PREFABS, from the pack's structures/prefab/), each whole. */
async function placePrefabs() {
  const list = S.PREFABS ?? [];
  for (let i = 0; i < list.length; i++) {
    const pf = list[i], key = `tpl:pf:${i}`;
    if (world.getDynamicProperty(key) === GEN_VERSION) continue;
    const id = `prefab:${pf.name}`;
    const st = world.structureManager.get(id);
    if (!st) {
      log(`prefab ${pf.name}: NOT placed - no structures/prefab/${pf.name}.mcstructure in the pack`);
      missed++;
      continue;
    }
    progress = `prefab ${pf.name}`;
    const area = `tpl_pf_${i}`;
    await loadArea(area, { x: pf.x - 1, z: pf.z - 1 }, { x: pf.x + st.size.x, z: pf.z + st.size.z });
    try {
      // the structure's empty cells keep whatever is there (trees, hills): clear its box first
      fill({ x: pf.x, y: pf.y + 1, z: pf.z }, { x: pf.x + st.size.x - 1, y: pf.y + st.size.y - 1, z: pf.z + st.size.z - 1 }, "minecraft:air");
      world.structureManager.place(st, ow(), { x: pf.x, y: pf.y, z: pf.z }, { includeEntities: false });
      log(`world: prefab ${pf.name} placed at ${pf.x} ${pf.y} ${pf.z} (${st.size.x} x ${st.size.y} x ${st.size.z})`);
    } catch (e) {
      log(`prefab ${pf.name}: NOT placed - ${e}`);
      missed++;
    }
    await unloadArea(area);
    world.setDynamicProperty(key, GEN_VERSION);
  }
}

/** Loads the whole map (in pieces) and runs fn(x0, x1) for each piece, e.g. for a reset. */
export async function withWholeWorld(fn) {
  const list = slices();
  const names = [];
  // ticking areas are limited to 10, so do it in groups
  for (let g = 0; g < list.length; g += 8) {
    const group = list.slice(g, g + 8);
    for (let k = 0; k < group.length; k++) {
      const [x0, x1] = group[k];
      const n = `tpl_all_${g + k}`;
      names.push(n);
      await loadArea(n, { x: x0, z: -geo.WALL_Z }, { x: x1 - 1, z: geo.WALL_Z }, 60);
    }
    try {
      fn(group[0][0], group[group.length - 1][1]);
    } catch (e) {
      log(`withWholeWorld: ${e}`);
    }
    for (const n of names.splice(0)) await unloadArea(n);
  }
}
