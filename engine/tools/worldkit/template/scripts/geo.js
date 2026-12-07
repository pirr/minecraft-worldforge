// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// The map math, built from your map.js: heights, ridges with gate tunnels, sites, roads, stairs,
// rivers with bridges. Pure math with no game imports, so node runs it too (geocheck, lint).
//
// For content files (map.js, structures.js, story.js, mechanics.js) the useful exports are:
//   G                 y of the flat world's grass (-61); heights in map.js are relative to it
//   ground(x, z)      world y of the first air block above the ground (stand here, place here)
//   site(id, dx, dz)  { x, y, z } of a spot in a site, dx/dz blocks from its centre (NPCs, camps)
//   siteY(id)         world y of the first air block at a site centre (build structures on it)
//   column(x, z)      { h, kind, land, path, fluid, fluidTop } of one column
//   zoneAt(x)         land index at x;  LANDS, SITES, RIDGES;  fbm, rnd (noise)
import * as M from "./map.js";
import { fbm, rnd } from "./noise.js";
import { STYLES, STYLE_DEFAULTS } from "./styles.js";
export { fbm, rnd };

export const G = -61;
export const Z_HALF = M.Z_HALF ?? 56; // playable |z|
export const WALL_Z = Z_HALF + 14; // outer mountains reach this |z|
export const GATE_HALF = 2; // gate tunnels are |z| <= 2

const bad = (msg) => {
  throw new Error(`map.js: ${msg}`);
};
if (!Array.isArray(M.LANDS) || M.LANDS.length < 1) bad("export LANDS = [{ id, name, x0, x1, style }, ...]");
export const LANDS = M.LANDS.map((l, i) => {
  if (l.style !== undefined && !STYLES[l.style]) bad(`land ${l.id}: unknown style "${l.style}" (styles: ${Object.keys(STYLES).join(", ")})`);
  return { ...STYLE_DEFAULTS, ...STYLES[l.style ?? "meadow"], ...l, i };
});
LANDS.forEach((l, i) => {
  if (!l.id || !l.name) bad(`land ${i}: needs id and name`);
  if (!Number.isInteger(l.x0) || !Number.isInteger(l.x1) || l.x1 - l.x0 < 48) bad(`land ${l.id}: x0 and x1 must be whole numbers, at least 48 apart`);
  const next = LANDS[i + 1];
  if (next && (next.x0 - l.x1 < 6 || next.x0 - l.x1 > 24)) bad(`between land ${l.id} (x1 ${l.x1}) and land ${next.id} (x0 ${next.x0}) there must be a ridge 6..24 blocks wide; 8 is usual`);
});
export const SITES = M.SITES ?? {};
export const X_MIN = LANDS[0].x0;
export const X_MAX = LANDS[LANDS.length - 1].x1;
export const GEN_X0 = X_MIN - 16; // generated area, including the outer walls
export const GEN_X1 = X_MAX + 16;
// Ridge i separates land i and land i+1; its gate tunnel is at |z| <= GATE_HALF.
export const RIDGES = LANDS.slice(0, -1).map((l, i) => ({ i, x0: l.x1, x1: LANDS[i + 1].x0 }));
export const RIVERS = (M.RIVERS ?? []).map((r) => ({ half: 3, level: 1, depth: 3, fluid: "water", ...r }));
// short roads into and out of every gate tunnel, so the tunnels always meet a road
const STUBS = RIDGES.flatMap((r) => [[[r.x0 - 8, 0], [r.x0 - 1, 0]], [[r.x1, 0], [r.x1 + 7, 0]]]);
export const ROUTES = [...(M.ROUTES ?? []), ...STUBS];
export const STAIRS = M.STAIRS ?? [];
export const WALK_CHECKS = M.WALK_CHECKS ?? [];

export function landIndex(x) {
  for (let i = 0; i < LANDS.length; i++) if (x >= LANDS[i].x0 && x < LANDS[i].x1) return i;
  return -1;
}
/** Which land a player at x counts as being in (ridges split down the middle). */
export function zoneAt(x) {
  for (let i = 0; i < RIDGES.length; i++) if (x < (RIDGES[i].x0 + RIDGES[i].x1) / 2) return i;
  return LANDS.length - 1;
}
export const landName = (i) => LANDS[i]?.name ?? "?";
const clampZ = (z) => Math.max(-Z_HALF, Math.min(Z_HALF, z));

// ── Natural heights ─────────────────────────────────────────────────────────
function landH(i, x, z) {
  const L = LANDS[i];
  if (typeof L.height === "function") return L.height(x, z);
  const [base, amp, scale] = L.hills;
  return base + amp * fbm(x / scale, z / scale, i + 1);
}
const siteBaseCache = {};
/** Height of a site's flat area (relative to G): its `base`, or the natural height at its centre. */
export function siteBase(id) {
  if (siteBaseCache[id] === undefined) {
    const s = SITES[id];
    if (!s) throw new Error(`no site "${id}" in map.js SITES`);
    const i = landIndex(s.x);
    siteBaseCache[id] = s.base ?? Math.round(landH(i < 0 ? 0 : i, s.x, s.z));
  }
  return siteBaseCache[id];
}
/** World y of the first air block at a site centre (sites are flat: the same anywhere inside r). */
export const siteY = (id) => G + siteBase(id) + 1;
/** A spot in a site: dx/dz blocks from its centre, standing on the ground (NPCs, camps, bosses). */
export const site = (id, dx = 0, dz = 0) => ({ x: SITES[id].x + dx + 0.5, y: siteY(id), z: SITES[id].z + dz + 0.5 });

/** Land height with the sites flattened (each with a blend ring), before roads and rivers. */
function naturalH(i, x, z) {
  let h = landH(i, x, clampZ(z));
  for (const id in SITES) {
    const s = SITES[id];
    if (!(s.r > 0)) continue;
    const blend = s.blend ?? 4;
    const d = Math.hypot(x - s.x, z - s.z);
    if (d > s.r + blend) continue;
    const b = siteBase(id);
    h = d <= s.r ? b : b + (h - b) * ((d - s.r) / blend);
  }
  return h;
}

// ── Roads and stairs ────────────────────────────────────────────────────────
let pathMap; // "x,z" -> height override (or null = keep the natural height)
function addPathPoint(x, z, h) {
  const k = `${x},${z}`;
  const old = pathMap.get(k);
  if (old === undefined || (h !== null && (old === null || h > old))) pathMap.set(k, h);
}
function rasterize(points, heightAt, halfWidth = 1.3) {
  for (let s = 0; s < points.length - 1; s++) {
    const [ax, az] = points[s];
    const [bx, bz] = points[s + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(len * 2));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const cx = ax + (bx - ax) * t;
      const cz = az + (bz - az) * t;
      const h = heightAt ? heightAt(t) : null;
      for (let dx = -2; dx <= 2; dx++)
        for (let dz = -2; dz <= 2; dz++) {
          const x = Math.round(cx) + dx;
          const z = Math.round(cz) + dz;
          if (Math.hypot(x - cx, z - cz) <= halfWidth) addPathPoint(x, z, h);
        }
    }
  }
}
const natAt = (x, z) => {
  const i = landIndex(x);
  return i < 0 ? 0 : naturalH(i, x, z);
};
/** The two ends of a stair: { x, z0, z1 } runs along z, { z, x0, x1 } runs along x. */
export const stairEnds = (s) => (s.x0 !== undefined ? [[s.x0, s.z], [s.x1, s.z]] : [[s.x, s.z0], [s.x, s.z1]]);
function buildPaths() {
  pathMap = new Map();
  for (const r of ROUTES) rasterize(r, null);
  for (const s of STAIRS) {
    const [a, b] = stairEnds(s);
    const h0 = s.from ?? Math.round(natAt(a[0], a[1]));
    const h1 = s.to ?? Math.round(natAt(b[0], b[1]));
    rasterize([a, b], (t) => Math.round(h0 + (h1 - h0) * t));
  }
}
export function isPath(x, z) {
  if (!pathMap) buildPaths();
  return pathMap.has(`${x},${z}`);
}

// ── Rivers ──────────────────────────────────────────────────────────────────
function segDist(px, pz, [ax, az], [bx, bz]) {
  const vx = bx - ax;
  const vz = bz - az;
  const l2 = vx * vx + vz * vz;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / l2)) : 0;
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}
/** The nearest river within its half width + 64 blocks: { r, d }. */
function riverAt(x, z) {
  let best;
  for (const r of RIVERS)
    for (let k = 0; k < r.points.length - 1; k++) {
      const d = segDist(x, z, r.points[k], r.points[k + 1]);
      if (d <= r.half + 64 && (!best || d < best.d)) best = { r, d };
    }
  return best;
}
const inRiver = (x, z) => {
  const w = riverAt(x, z);
  return !!w && w.d <= w.r.half;
};

// ── Final terrain ───────────────────────────────────────────────────────────
function landColumn(x, z) {
  const i = landIndex(x);
  const L = LANDS[i];
  let h = naturalH(i, x, z);
  const ph = pathMap.get(`${x},${z}`);
  const path = ph !== undefined;
  if (path && ph !== null) h = ph;
  else if (path && L.water !== undefined) h = Math.max(h, L.water + 1);
  const w = RIVERS.length ? riverAt(x, z) : undefined;
  if (w) {
    const { r, d } = w;
    const water = { fluid: r.fluid, fluidTop: r.level, bed: r.level - r.depth, land: i };
    if (d <= r.half) {
      // a road over a river is a bridge, one block above the water, level with the banks
      if (path) return { h: r.level + 1, kind: "bridge", path: true, ...water };
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]])
        if (isPath(x + dx, z + dz) && inRiver(x + dx, z + dz)) return { h: r.level + 1, kind: "bridge", edge: true, path: false, ...water };
      return { h: water.bed, kind: "land", path: false, river: true, ...water };
    }
    // banks rise at most 1 block per block from the water, so anyone can climb out anywhere
    const cap = r.level + Math.ceil(d - r.half);
    if (h > cap) h = cap;
    if (d <= r.half + 1.5 && h < r.level + 1) h = r.level + 1;
  }
  h = Math.round(h);
  let res = { h, kind: "land", land: i, path };
  if (L.water !== undefined && h < L.water) {
    res.fluid = "water";
    res.fluidTop = L.water;
  }
  if (typeof M.shape === "function") res = M.shape(x, z, res) ?? res;
  return res;
}
/** Height a player stands at when entering a tunnel from a land (water counts at its surface). */
function edgeFloor(x) {
  const c = landColumn(x, 0);
  return c.fluid && c.fluidTop >= c.h ? c.fluidTop + 1 : c.h;
}

/**
 * Terrain at a column: { h, kind, land, path, fluid, fluidTop, ... }. h is the height of the top
 * solid block relative to G; kind is "land" | "ridge" | "wall" | "bridge"; fluid ("water" or
 * "lava") fills from above h up to fluidTop. Ridge columns in a gate tunnel have tunnel: true and
 * floor (the tunnel floor height).
 */
export function column(x, z) {
  if (!pathMap) buildPaths();
  const az = Math.abs(z);
  // outer mountains
  if (az > Z_HALF || x < X_MIN || x >= X_MAX) {
    const cx = Math.max(X_MIN, Math.min(X_MAX - 1, x));
    const cz = clampZ(z);
    const out = Math.max(az - Z_HALF, X_MIN - x, x - (X_MAX - 1), 0);
    const i = landIndex(cx);
    const edge = i >= 0 ? landH(i, cx, cz) : ridgeH(cx, cz);
    const h = Math.max(edge, 0) + 12 + out * 1.4 + 5 * fbm(x / 9, z / 9, 13);
    return { h: Math.round(h), kind: "wall", land: Math.max(0, zoneAt(cx)) };
  }
  const ridge = RIDGES.find((r) => x >= r.x0 && x < r.x1);
  if (ridge) {
    const h = Math.round(ridgeH(x, z));
    if (az <= GATE_HALF + 1) {
      const hl = edgeFloor(ridge.x0 - 1);
      const hr = edgeFloor(ridge.x1);
      const t = (x - ridge.x0) / (ridge.x1 - ridge.x0 - 1);
      return { h, kind: "ridge", tunnel: az <= GATE_HALF, floor: Math.round(hl + (hr - hl) * t), land: ridge.i };
    }
    return { h, kind: "ridge", land: ridge.i };
  }
  return landColumn(x, z);
}
function ridgeH(x, z) {
  const r = RIDGES.find((q) => x >= q.x0 && x < q.x1) ?? RIDGES[0];
  const cz = clampZ(z);
  return Math.max(landH(r.i, r.x0 - 1, cz), landH(r.i + 1, r.x1, cz)) + 14 + 5 * fbm(x / 7, z / 7, 11);
}

/** World y of the first air block above the ground at (x, z): where a player stands. */
export const ground = (x, z) => G + column(Math.floor(x), Math.floor(z)).h + 1;

/** The site (id) whose flat area plus pad contains (x, z), if any. */
export function nearSite(x, z, pad = 0) {
  for (const id in SITES) {
    const s = SITES[id];
    if (Math.hypot(x - s.x, z - s.z) <= (s.r ?? 0) + pad) return id;
  }
  return undefined;
}
