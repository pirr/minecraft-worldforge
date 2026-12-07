// Checks an M27 switch path layout mathematically (03-mechanics.md M27): a breadth-first search over
// every state (where the walker is: at the start or on stone i; which groups are up). Moves: the guide
// pulls one lever (more than maxOn up -> every stone falls; dropping the walker's own stone is a fall,
// never part of a solution), or the walker steps onto a neighbouring stone that is up (4 neighbours,
// at most 1 block up or down). The start touches only the first stone. Goal: the last stone.
//   node tools/worldkit/switchcheck.mjs addon/<id>_bp     (lint runs the same check)
// Reports: solvable or not, the shortest solution (pulls and steps), whether it can be done without
// ever lowering a lever (too easy), shortcuts (a stone touching a later one), and whether the solo
// rhythm (groups k and k+1 up in turn) lets one player cross.

const bits = (m) => { let n = 0; for (; m; m &= m - 1) n++; return n; };

/** stones: [[x, y, z, group], ...] in walking order. Returns a report. */
export function checkSwitchPath(stones, { maxOn = 2 } = {}) {
  const n = stones.length;
  const G = Math.max(...stones.map((s) => s[3])) + 1;
  const near = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[2] - b[2]) === 1 && Math.abs(a[1] - b[1]) <= 1;
  const adj = stones.map((a, i) => stones.map((b, j) => (i !== j && near(a, b) ? j : -1)).filter((j) => j >= 0));
  const out = { stones: n, groups: G, maxOn, errors: [], warnings: [], notes: [] };
  for (let i = 0; i + 1 < n; i++) if (!near(stones[i], stones[i + 1])) out.errors.push(`stones ${i} and ${i + 1} do not touch (4 neighbours, at most 1 up/down): the walker can't step between them`);
  for (let i = 0; i + 1 < n; i++) if (stones[i][3] === stones[i + 1][3]) out.warnings.push(`stones ${i} and ${i + 1} are in the same group ${stones[i][3]}: that step needs no switching`);
  for (let i = 0; i < n; i++) for (const j of adj[i]) if (j > i + 1) out.warnings.push(`shortcut: stone ${i} touches stone ${j} (skips ${j - i - 1})`);
  if (G <= maxOn) out.warnings.push(`only ${G} groups and ${maxOn} may be up at once: raise all and walk - no puzzle (use more groups or maxOn ${G - 1})`);

  // BFS over (pos, mask); pos -1 = the start; track whether a lever was ever lowered
  const key = (pos, mask) => (pos + 1) * (1 << G) + mask;
  const solve = (allowLower) => {
    const prev = new Map([[key(-1, 0), null]]);
    const q = [[-1, 0]];
    for (let h = 0; h < q.length; h++) {
      const [pos, mask] = q[h];
      if (pos === n - 1) {
        const path = [];
        for (let k = key(pos, mask); prev.get(k); k = prev.get(k).from) path.push(prev.get(k).move);
        return path.reverse();
      }
      const nexts = [];
      for (let g = 0; g < G; g++) {
        const lowering = !!(mask & (1 << g));
        if (lowering && !allowLower) continue;
        let m = mask ^ (1 << g);
        if (bits(m) > maxOn) m = 0;
        if (pos >= 0 && !(m & (1 << stones[pos][3]))) continue; // the walker's stone falls: a fall, not a move
        nexts.push([pos, m, `lever ${g} ${lowering ? "down" : "up"}${bits(mask ^ (1 << g)) > maxOn ? " (too many: all fall)" : ""}`]);
      }
      for (const j of pos < 0 ? [0] : adj[pos]) if (mask & (1 << stones[j][3])) nexts.push([j, mask, `step to stone ${j}`]);
      for (const [p2, m2, move] of nexts) {
        const k = key(p2, m2);
        if (prev.has(k)) continue;
        prev.set(k, { from: key(pos, mask), move });
        q.push([p2, m2]);
      }
    }
    return null;
  };
  const sol = solve(true);
  if (!sol) out.errors.push("no solution: the guide can't raise the stones so the walker reaches the last one");
  else {
    out.solution = sol;
    out.pulls = sol.filter((m) => m.startsWith("lever")).length;
    out.steps = sol.length - out.pulls;
    out.lowers = sol.filter((m) => m.includes("down")).length;
    if (solve(false)) out.warnings.push("solvable without ever lowering a lever: too easy (more stones in a row, or fewer may be up)");
    out.notes.push(`shortest solution: ${out.pulls} lever pulls (${out.lowers} down) and ${out.steps} steps`);
  }
  // solo rhythm: groups k and k+1 are up together, so every step must go from group g to group g+1 (mod G)
  const badSolo = [];
  for (let i = 0; i + 1 < n; i++) if ((stones[i][3] + 1) % G !== stones[i + 1][3]) badSolo.push(i);
  if (badSolo.length) out.errors.push(`solo rhythm (groups k and k+1 up in turn) can't carry one player: steps ${badSolo.map((i) => `${i}->${i + 1}`).join(", ")} don't go to the next group`);
  return out;
}

/** Every switch path of a pack (BARRIERS made by switchStones carry .switchPath). */
export function switchPathsOf(BARRIERS) {
  const seen = new Map();
  for (const b of Object.values(BARRIERS ?? {})) if (b.switchPath && !seen.has(b.switchPath.id)) seen.set(b.switchPath.id, b.switchPath);
  return [...seen.values()];
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const { resolve, join } = await import("node:path");
  const { mkdtempSync, cpSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const pack = resolve(process.argv[2] ?? "");
  const tmp = mkdtempSync(join(tmpdir(), "sw-"));
  cpSync(join(pack, "scripts"), tmp, { recursive: true });
  writeFileSync(join(tmp, "package.json"), '{"type":"module"}');
  const st = await import(join(tmp, "structures.js"));
  const paths = switchPathsOf(st.BARRIERS);
  if (!paths.length) console.log("no switch path (switchStones) in this pack");
  for (const sp of paths) {
    const r = checkSwitchPath(sp.stones, sp);
    console.log(`switch path "${sp.id}": ${r.stones} stones, ${r.groups} groups, at most ${r.maxOn} up`);
    for (const e of r.errors) console.log(`FAIL ${e}`);
    for (const w of r.warnings) console.log(`warn ${w}`);
    for (const x of r.notes) console.log(`note ${x}`);
    if (r.solution) console.log("     " + r.solution.join(" -> "));
  }
}
