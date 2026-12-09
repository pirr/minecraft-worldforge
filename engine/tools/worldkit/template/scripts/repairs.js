// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Applies the bench's repairs (fixes.js, written by tools/worldkit/autofix.mjs) to the story data once, when the scripts load:
// an NPC or a camp spawn that stood inside a block or in the air is moved to the nearest spot it can stand on; a gate players
// could walk around gets a wall across the land on its x (crossWall, its gap where the gate is). main.js imports
// this file first, so every other module sees the repaired positions; lint (content-check.mjs) imports it the same way.
// A button or frame hanging on air (it is not placed at all) is turned to stand on the ground under it, or gets a block to
// hang on (SUPPORTS).
import * as T from "./story.js";
import * as F from "./fixes.js";
import * as ST from "./structures.js";
import { crossWall, at as put, mc } from "./build.js";

const same = (p, w) => !!p && Array.isArray(w) && Math.floor(p.x) === w[0] && Math.floor(p.y) === w[1] && Math.floor(p.z) === w[2];
const at = (a) => ({ x: a[0] + 0.5, y: a[1], z: a[2] + 0.5 });
export const APPLIED = [];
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
