// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Applies the bench's repairs (fixes.js, written by tools/worldkit/autofix.mjs) to the story data once, when the scripts load:
// an NPC or a camp spawn that stood inside a block or in the air is moved to the nearest spot it can stand on; a gate players
// could walk around gets a wall across the land on its x (crossWall, its gap where the gate is). main.js imports
// this file first, so every other module sees the repaired positions; lint (content-check.mjs) imports it the same way.
// A button or frame hanging on air (it is not placed at all) is turned to stand on the ground under it, or gets a block to
// hang on (SUPPORTS). Stepping stones (M11) over dry ground get a pond under them (POOLS).
import * as T from "./story.js";
import * as F from "./fixes.js";
import * as ST from "./structures.js";
import { crossWall, at as put, mc } from "./build.js";
import { CHAPTERS } from "./story.js";

const same = (p, w) => !!p && Array.isArray(w) && Math.floor(p.x) === w[0] && Math.floor(p.y) === w[1] && Math.floor(p.z) === w[2];
const at = (a) => ({ x: a[0] + 0.5, y: a[1], z: a[2] + 0.5 });
export const APPLIED = [];

// ── M4 kit: arenas declared once (structures.js ARENAS), fights that name them (story.js FIGHTS.x.arena = "<name>") ──
// ARENAS = { hall: arena(120, 4, 11, { gap: "w" }) }: the ring goes to STRUCTURES, its barrier to BARRIERS as "arena_hall";
// a fight with arena: "hall" gets center, radius, arena { barrier, r, entry } and spawns inside the ring from it - the fight
// and its walls can't disagree (2026-12-08/09: "the arena is open" in 6 builds - the ring, its barrier and FIGHTS by hand).
for (const [name, a] of Object.entries(ST.ARENAS ?? {})) {
  if (!a?.center || typeof a.build !== "function") continue;
  if (Array.isArray(ST.STRUCTURES)) ST.STRUCTURES.push([a.center[0] - Math.ceil(a.r) - 1, () => a.build()]);
  if (ST.BARRIERS && !ST.BARRIERS[`arena_${name}`]) ST.BARRIERS[`arena_${name}`] = a.barrier;
}
for (const [id, f] of Object.entries(T.FIGHTS ?? {})) {
  if (typeof f?.arena !== "string") continue;
  const a = ST.ARENAS?.[f.arena];
  if (!a?.center) continue; // lint names the missing arena
  const [cx, cz] = a.center, k = Math.max(2, a.r - 3);
  f.center ??= [cx, cz];
  f.radius ??= a.r + 2;
  f.spawns ??= [[cx, cz - k], [cx + k, cz], [cx, cz + k], [cx - k, cz]];
  f.arena = { barrier: `arena_${f.arena}`, r: a.r, entry: a.entry };
  APPLIED.push(`fight ${id}: arena ${f.arena.barrier.slice(6)} (centre ${cx} ${cz}, r ${a.r})`);
}
for (const [id, r] of Object.entries(F.NPC_POS ?? {})) {
  const n = T.NPCS?.[id];
  if (n && same(n.pos, r.was)) { n.pos = at(r.now); APPLIED.push(`npc ${id} ${r.was.join(" ")} -> ${r.now.join(" ")}`); }
}
for (const [name, r] of Object.entries(F.CAMP_POS ?? {})) {
  const c = (T.CAMPS ?? []).find((c) => c?.name === name);
  if (c && same(c.pos, r.was)) { c.pos = at(r.now); APPLIED.push(`camp ${name} ${r.was.join(" ")} -> ${r.now.join(" ")}`); }
}
for (const w of F.WALLS ?? []) {
  const b = ST.BARRIERS?.[w.barrier];
  if (!b || JSON.stringify(b.boxes) !== JSON.stringify(w.boxes) || !Array.isArray(ST.STRUCTURES)) continue;
  ST.STRUCTURES.push([w.x, () => crossWall(w.x, w.z0, w.z1, w.wall ?? "cobblestone", w.h ?? 3)]);
  APPLIED.push(`wall at x ${w.x} round barrier ${w.barrier} (gap z ${w.z0}..${w.z1})`);
}
for (const r of F.SUPPORTS ?? []) {
  const f = (ST.FIXTURES ?? []).find((f) => f?.id === r.fixture);
  if (!f || !same(f, r.pos) || String(f.block).replace(/^minecraft:/, "") !== r.block) continue;
  if (r.facing !== undefined) { f.states = { ...(f.states ?? {}), facing_direction: r.facing }; APPLIED.push(`fixture ${r.fixture}: facing_direction ${r.facing} (on the ground under it)`); }
  if (r.at && Array.isArray(ST.STRUCTURES)) { const [x, y, z] = r.at; ST.STRUCTURES.push([x, () => put(x, y, z, mc(r.with ?? "stone"))]); APPLIED.push(`fixture ${r.fixture}: ${r.with ?? "stone"} at ${r.at.join(" ")} to hang on`); }
}
for (const r of F.POOLS ?? []) {
  const [ci, si] = String(r.step).split(".").map(Number), s = CHAPTERS?.[ci]?.steps?.[si];
  if (!s || !Array.isArray(s.at) || s.at[0] !== r.at[0] || s.at[1] !== r.at[1] || !Array.isArray(ST.STRUCTURES)) continue;
  const keep = new Set(r.keep ?? []), [x0, z0, x1, z1] = r.box, t = r.top;
  ST.STRUCTURES.push([x0, () => {
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      if (keep.has(`${x} ${z}`)) continue;
      put(x, t - 2, z, mc("dirt")); put(x, t - 1, z, mc("water")); put(x, t, z, mc("water"));
      for (let y = t + 1; y <= t + 3; y++) put(x, y, z, mc("air"));
    }
    for (const c of r.rim ?? []) { const [x, z] = c.split(" ").map(Number); put(x, t - 1, z, mc("dirt")); put(x, t, z, mc("grass_block")); }
  }]);
  APPLIED.push(`pond under the stepping stones of step ${r.step} (${x0} ${z0} .. ${x1} ${z1}, water top y ${t})`);
}
