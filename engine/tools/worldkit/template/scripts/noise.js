// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Deterministic noise for map math: the same (x, z) always gives the same number, in the game and
// in node (geocheck, lint). Never use Math.random() for terrain.

function hash(ix, iz, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, seed);
  const b = hash(ix + 1, iz, seed);
  const c = hash(ix, iz + 1, seed);
  const d = hash(ix + 1, iz + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
/** Smooth noise, about 0.3..0.7 (rarely 0..1). fbm(x / 40, z / 40, seed) gives hills ~40 blocks wide. */
export function fbm(x, z, seed, oct = 3) {
  let s = 0;
  let amp = 1;
  let f = 1;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    s += amp * vnoise(x * f, z * f, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return s / norm;
}
/** Deterministic random 0..1 for a block position. */
export const rnd = (x, z, seed = 0) => hash(x, z, seed + 977);
