// v5 (2026-12-05): extra lint checks for the mistakes that so far only verify.sh found (after a 10-minute run).
// Called by lint.mjs with the content-check context (the dry run of structures.js). From the runs of 4-5 Dec:
//  1. the playthrough script: `expect 0.7` after the last step 0.6 (the story is "done" there) - in 5 runs; a step id that does not
//     exist; no `expect done` at all.
//  2. an NPC or camp spot that floats or is inside a block at start (the selftest's "stands on minecraft:air", 4 runs); a marker or
//     fixture inside the box of a barrier without onlyAir (warning: the barrier erases it when it changes).
//  3. a barrier that is closed at start with onlyAir, where no cell of its box is free at start: closing puts its block only into
//     free cells, so the selftest says "expected closed at start".
import { existsSync, readFileSync } from "node:fs";
import { join, basename } from "node:path";

export function checkV5(pack, root, ctx, { fail, warn, ok }) {
  const id = basename(pack).replace(/_bp$/, "");
  let n = 0;
  const F = (m) => (n++, fail(m));
  // ── 1. playthrough script ────────────────────────────────────────────
  const pt = join(root, "tools", `${id}-playthrough.sh`);
  const story = ctx?.story;
  if (story?.CHAPTERS && existsSync(pt)) {
    const ids = story.CHAPTERS.flatMap((ch, ci) => ch.steps.map((_, si) => `${ci}.${si}`));
    const last = ids[ids.length - 1];
    const lines = readFileSync(pt, "utf8").split("\n");
    const ex = [];
    lines.forEach((l, i) => {
      const code = l.replace(/#.*$/, "");
      // expect and the agents' own wrappers (xexpect, expect2 ...); bash strips quotes around the id
      // `expect a..b` (a range, play.sh): both ends must be steps (or done)
      for (const m of code.matchAll(/(?:^|[;&|(]\s*|\s)\w*expect\w*\s+([^\s;#)]+)/g)) for (const e of m[1].replace(/^["']|["']$/g, "").split("..")) ex.push([e, i + 1]);
    });
    for (const [e, ln] of ex) {
      if (e === "done" || ids.includes(e)) continue;
      if (/^\d+\.\d+$/.test(e)) {
        const [c, s] = e.split(".").map(Number), [lc, ls] = last.split(".").map(Number);
        const after = c > lc || (c === lc && s > ls);
        F(`playthrough ${basename(pt)} line ${ln}: \`expect ${e}\` - there is no step ${e}. The story has steps ${ids[0]}..${last}` +
          (after ? `; after the last step ${last} the story is finished: write \`expect done\`` : " (count the steps of CHAPTERS in story.js from 0)"));
      }
    }
    const text = lines.join("\n");
    // a hand-written end check counts too (if [ "$k" = "done" ] ... "PASS step is done")
    if (!ex.some(([e]) => e === "done") && !/["']done["']|step is done/.test(text)) F(`playthrough ${basename(pt)}: no \`expect done\` - after the last step (${last}) the script must check \`expect done\` (the story is finished, there is no step after ${last})`);
    const seen = new Set(ex.map(([e]) => e));
    const miss = ids.slice(1).filter((s) => !seen.has(s));
    if (miss.length) warn(`playthrough ${basename(pt)}: no \`expect\` for step(s) ${miss.join(", ")} - put \`expect <step>\` after the action that should reach each step`);
    if (!n) ok(`playthrough script: ${ex.length} expects, ends with done, all step ids exist (${ids[0]}..${last})`);
  }
  if (!ctx) return;
  // ── 2./3. cells of markers, fixtures and barriers at start ────────────
  const { geo, st, lastWriteAt } = ctx;
  const barriers = st?.BARRIERS ?? {};
  const mc = (b) => (String(b).includes(":") ? String(b) : `minecraft:${b}`);
  const boxesOf = (b) => (b?.boxes ?? []).map(([a, c]) => [Math.min(a.x, c.x), Math.max(a.x, c.x), Math.min(a.y, c.y), Math.max(a.y, c.y), Math.min(a.z, c.z), Math.max(a.z, c.z)]);
  const inBox = (x, y, z, [x0, x1, y0, y1, z0, z1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1;
  const startAt = (x, y, z) => {  // the block a cell holds when the world is built, before barriers: structure write, else terrain
    const w = lastWriteAt(x, y, z);
    if (w !== undefined) return mc(w);
    const col = geo.column(x, z);
    if (y <= geo.G + col.h) return "ground";
    if (col.fluid && col.fluidTop !== undefined && y <= geo.G + col.fluidTop) return `minecraft:${col.fluid}`;
    return "minecraft:air";
  };
  let m2 = 0;
  // markers and fixtures are placed after the structures and barriers (gen.js restoreDynamic), so only a barrier that changes
  // during play can erase them: a barrier without onlyAir fills its whole box when it opens or closes
  const boxWarn = (what, x, y, z) => {
    for (const [bid, b] of Object.entries(barriers))
      if (!b.onlyAir && boxesOf(b).some((bx) => inBox(x, y, z, bx))) warn(`structures.js ${what} (${x} ${y} ${z}) is inside barrier ${bid}'s box: when the barrier opens or closes it fills the whole box and erases it - move it out, or give the barrier onlyAir: true`);
  };
  for (const m of st?.MARKERS ?? []) boxWarn(`marker ${m.id}`, m.x, m.y ?? geo.ground(m.x, m.z), m.z);
  for (const f of st?.FIXTURES ?? []) boxWarn(`fixture ${f.id}`, f.x, f.y, f.z);
  for (const [bid, b] of Object.entries(barriers)) {
    if (b.closed === false || !b.onlyAir) continue;
    const blk = mc(b.block), open = mc(b.openBlock ?? "minecraft:air");
    let any = false, cells = 0;
    const seen = new Map();
    for (const [x0, x1, y0, y1, z0, z1] of boxesOf(b))
      for (let x = x0; x <= x1 && !any; x++) for (let y = y0; y <= y1 && !any; y++) for (let z = z0; z <= z1 && !any; z++) {
        cells++; const s = startAt(x, y, z); seen.set(s, (seen.get(s) ?? 0) + 1);
        if (s === blk || s === open) any = true;
      }
    if (!any && cells) { m2++; F(`structures.js barrier ${bid}: closed at start with onlyAir, so it puts ${blk} only into cells that hold ${open} - but at start every cell of its box holds ${[...seen.keys()].slice(0, 3).join(", ")} (ground or a structure). The selftest will say "expected closed at start". Move the box to free cells, or drop onlyAir`); }
  }
  // closed barriers at start (gen.js: barriers are set after the structures)
  const closedAt = (x, y, z, s0) => {
    for (const b of Object.values(barriers)) {
      if (b.closed === false || !boxesOf(b).some((bx) => inBox(x, y, z, bx))) continue;
      if (!b.onlyAir || s0 === mc(b.openBlock ?? "minecraft:air")) return mc(b.block);
    }
    return s0;
  };
  const at0 = (x, y, z) => closedAt(x, y, z, startAt(x, y, z));
  const FREE = /(^|:)(air|short_grass|tall_grass|fern|large_fern|[a-z_]*carpet|snow_layer|[a-z_]*torch|[a-z_]*button|[a-z_]*pressure_plate|lever|[a-z_]*rail|[a-z_]*mushroom|[a-z_]*sapling|deadbush|vine|poppy|dandelion|[a-z_]*tulip|cornflower|oxeye_daisy|azure_bluet|allium|blue_orchid|lily_of_the_valley|pink_petals|lantern|soul_lantern|[a-z_]*_sign|[a-z_]*_banner|(?!iron_)[a-z_]*_door)$/;
  const standsAt = (x, y, z) => { const b = at0(x, y - 1, z); return b !== "minecraft:air" && !/water|lava|campfire|magma|fire|cactus|sweet_berry|powder_snow|pointed_dripstone|fence|wall\b|_wall$/.test(b) && !FREE.test(b) && FREE.test(at0(x, y, z)) && FREE.test(at0(x, y + 1, z)); };
  // the nearest spot it can stand on: up to 3 blocks aside, 4 up or down; the same column first (a building's floor over the
  // terrain height). autofix.mjs reads "the nearest spot it can stand on is X Y Z" and moves it there (fixes.js)
  const nearest = (x, y, z) => {
    for (let r = 0; r <= 3; r++)
      for (const dy of [0, 1, -1, 2, -2, 3, -3, 4, -4])
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++)
          if (Math.max(Math.abs(dx), Math.abs(dz)) === r && (r || dy) && standsAt(x + dx, y + dy, z + dz)) return [x + dx, y + dy, z + dz];
  };
  const spot = (p, what) => {
    if (!p || !Number.isFinite(p.x)) return;
    const x = Math.floor(p.x), y = Math.floor(p.y), z = Math.floor(p.z);
    const below = at0(x, y - 1, z), feet = at0(x, y, z), head = at0(x, y + 1, z);
    const nb = () => { const n = nearest(x, y, z); return n ? `; the nearest spot it can stand on is ${n.join(" ")}` : ""; };
    if (below === "minecraft:air" || /water|lava/.test(below))
      { m2++; F(`${what} at ${x} ${y} ${z}: it stands on ${below} at start (it floats) - put it on a built floor or the ground (the selftest checks this; site(...) and ground() give the TERRAIN height, not a building's floor)${nb()}`); }
    else if (!FREE.test(feet) || !FREE.test(head))
      { m2++; F(`${what} at ${x} ${y} ${z}: ${!FREE.test(feet) ? feet : head} fills its ${!FREE.test(feet) ? "feet" : "head"} cell at start - it is inside a block; move it up or aside${nb()}`); }
  };
  for (const [k, n] of Object.entries(story?.NPCS ?? {})) spot(n.pos, `story.js npc ${k}`);
  for (const c of story?.CAMPS ?? []) spot(c.pos, `story.js camp ${c.name} spawn`);
  if (!m2) ok(`v5 start state: every closed onlyAir barrier has free cells, ${Object.keys(story?.NPCS ?? {}).length} NPC and ${(story?.CAMPS ?? []).length} camp spots stand on solid ground with free feet and head`);
}
