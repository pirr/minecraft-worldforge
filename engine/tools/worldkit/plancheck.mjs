// v7 (2026-12-06): the world checked against the planner's plan (PLAN.json in the project root), by meaning.
// A generalisation of v6 sheetcheck.mjs: instead of the hard-coded «Теремок» it reads the plan's contract (site ids and
// places, step flags and mechanics, fights, riddles, M2/M7/M8 details, twist, side quest, finale) and fails what is missing
// or different. Called from sheetcheck.mjs with lint's content-check context.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function checkPlan(pack, root, ctx, { fail, warn, ok }, helpers) {
  const pp = process.env.PLAN_FILE || join(root, "PLAN.json");
  if (!existsSync(pp) || !ctx?.story?.CHAPTERS) return;
  let P;
  try { P = JSON.parse(readFileSync(pp, "utf8")); } catch (e) { fail(`plan: PLAN.json is not valid JSON (${e.message})`); return; }
  const { geo, st, story, rec } = ctx;
  const { nearReach, reachable, setsFlag, mechSrc } = helpers;
  let n = 0;
  // a step the staged bench simplified (its mechanic failed; players now reach its place - PLAN.json "simplified"): its
  // mechanic's own checks are notes, the step itself (story step, flag set) is still checked
  const simp = new Set((P.steps ?? []).filter((s) => s.simplified).map((s) => s.id));
  const F = (item, m) => {
    const sid = /^step (\w+)/.exec(item)?.[1];
    if (sid && simp.has(sid) && !/no story step|no talk step|no fight step|nothing in mechanics\.js sets flag/.test(m)) return console.log(`note plan ${item} (simplified by the bench): ${m}`);
    n++; fail(`plan ${item}: ${m}`);
  };
  const steps = story.CHAPTERS.flatMap((ch, ci) => ch.steps.map((s, si) => ({ ...s, key: `${ci}.${si}`, idx: steps0(ci, si) })));
  function steps0(ci, si) { return story.CHAPTERS.slice(0, ci).reduce((a, c) => a + c.steps.length, 0) + si; }
  const bare = (b) => String(b ?? "").replace(/^minecraft:/, "");
  const low = (s) => String(s ?? "").toLowerCase().replace(/ё/g, "е").replace(/§./g, "").trim();
  const dxz = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const S = geo.SITES ?? {}, PS = P.sites ?? {};
  const at = (p) => (p && PS[p.site] ? [PS[p.site].x + (p.dx ?? 0), PS[p.site].z + (p.dz ?? 0)] : undefined);
  const barriers = st?.BARRIERS ?? {}, markers = st?.MARKERS ?? [], fixtures = st?.FIXTURES ?? [], fights = story.FIGHTS ?? {};
  const boxes = (b) => (b?.boxes ?? []).map(([a, c]) => [Math.min(a.x, c.x), Math.max(a.x, c.x), Math.min(a.y, c.y), Math.max(a.y, c.y), Math.min(a.z, c.z), Math.max(a.z, c.z)]);
  const cells = (bs) => bs.reduce((a, b) => a + boxes(b).reduce((t, [x0, x1, y0, y1, z0, z1]) => t + (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1), 0), 0);
  const centre = (b) => { const bx = boxes(b); if (!bx.length) return undefined; const [x0, x1, , , z0, z1] = bx[0]; return [(x0 + x1) / 2, (z0 + z1) / 2]; };

  // ── land and sites: same ids, same places (the contract) ──
  const L = P.world?.land;
  if (L && (geo.LANDS ?? []).length === 1) {
    const g = geo.LANDS[0];
    if (Math.abs(g.x0 - L.x0) > 4 || Math.abs(g.x1 - L.x1) > 8) F("land", `map.js land is x ${g.x0}..${g.x1}, the plan says ${L.x0}..${L.x1}`);
    if (L.style && g.style !== L.style) warn(`plan land: style "${g.style}", the plan says "${L.style}"`);
  }
  for (const [k, p] of Object.entries(PS)) {
    const s = S[k];
    if (!s) { F(`site ${k}`, `map.js SITES has no "${k}" - the plan's site ids are the contract (use the same id, x ${p.x}, z ${p.z}, r ${p.r})`); continue; }
    if (dxz([s.x, s.z], [p.x, p.z]) > 4 || Math.abs((s.r ?? 0) - p.r) > 3) F(`site ${k}`, `map.js has it at x ${s.x} z ${s.z} r ${s.r}, the plan at x ${p.x} z ${p.z} r ${p.r} - keep the plan's place`);
    // something is built there (blocks recorded by the dry run of structures.js within the site)
    if (rec && k !== "camp") {
      const blocks = rec.filter((r) => r.a && !/^(air|cave_air|water)$/.test(bare(r.blk)) && dxz([(r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2], [s.x, s.z]) <= s.r + 2);
      const vol = blocks.reduce((a, r) => a + (Math.abs(r.b.x - r.a.x) + 1) * (Math.abs(r.b.y - r.a.y) + 1) * (Math.abs(r.b.z - r.a.z) + 1), 0);
      const prefab = (st.PREFABS ?? []).some((pf) => dxz([pf.x, pf.z], [s.x, s.z]) <= s.r + 4);
      const things = [...fixtures, ...markers, ...Object.values(story.NPCS ?? {}).map((x) => x.pos ?? {})].filter((f) => Number.isFinite(f.x) && dxz([f.x, f.z], [s.x, s.z]) <= s.r + 2).length;
      if (vol < 8 && !prefab && !things) F(`site ${k}`, `nothing is built at ${k} (${vol} blocks in structures.js within r ${s.r}) - the plan says: ${String(p.what ?? "").slice(0, 100)}`);
    }
  }

  // ── NPCs: same ids, names, in their site ──
  for (const [k, p] of Object.entries(P.npcs ?? {})) {
    const npc = story.NPCS?.[k];
    if (!npc) { F(`npc ${k}`, `story.js NPCS has no "${k}" (${p.name}) - keep the plan's NPC ids`); continue; }
    if (p.name && !low(npc.name).includes(low(p.name).split(/[\s-]/)[0])) warn(`plan npc ${k}: name "${npc.name}", the plan says "${p.name}"`);
    const want = String(p.mob ?? "npc").replace(/^minecraft:/, ""), got = String(npc.type ?? "npc").replace(/^minecraft:/, "");
    if (want !== got) F(`npc ${k}`, `story.js NPCS.${k}.type is "${got}", the plan makes ${p.name} a "${want}" - set type: "${want}"`);
    const s = PS[p.site];
    if (s && npc.pos && dxz([npc.pos.x, npc.pos.z], [s.x, s.z]) > s.r + 3) F(`npc ${k}`, `stands at ${Math.round(npc.pos.x)} ${Math.round(npc.pos.z)}, outside its plan site ${p.site} (x ${s.x} z ${s.z} r ${s.r})`);
  }

  // ── main steps: each plan step is a story step with its flag (fight step for M3/M4), in the plan's order ──
  const riddleById = Object.fromEntries((P.riddles ?? []).map((r) => [r.id, r]));
  const found = [];
  // underwater site (2026-12-06): deep water at the plan's place and no air loss there
  for (const [k, p] of Object.entries(P.sites ?? {})) {
    if (!p?.underwater) continue;
    let col; try { col = geo.column(Math.round(p.x), Math.round(p.z)); } catch {}
    if (!col || col.fluid !== "water" || (col.fluidTop ?? 0) - col.h < 4) F(`site ${k} (underwater)`, `the plan puts it under water, but map.js has ${col ? (col.fluid ? `water only ${(col.fluidTop ?? 0) - col.h} deep` : "dry land") : "nothing"} at x ${p.x} z ${p.z} - a lake 5+ deep from shape() (03 "Underwater stage")`);
    if (!/water_breathing/.test(mechSrc)) F(`site ${k} (underwater)`, `nothing gives water_breathing in the lake (a TICKS function, 03 "Underwater stage") - players would drown`);
  }
  for (const ps of P.steps ?? []) {
    let s;
    if (ps.mechanic === "M4" || (ps.mechanic === "M3" && ps.details?.fight && !steps.some((x) => x.flag === ps.flag))) s = steps.find((x) => x.type === "fight" && x.fight === (ps.details?.fight ?? ps.flag));
    else if (ps.mechanic === "M6" || ps.mechanic === "M18") s = steps.find((x) => x.type === "talk" && (x.choices ?? []).some((c) => c.flag === ps.flag)) ?? steps.find((x) => x.flag === ps.flag);
    else s = steps.find((x) => x.flag === ps.flag);
    if (!s) F(`step ${ps.id}`, ps.mechanic === "M4" ? `no fight step with fight "${ps.details?.fight}" - add { type: "fight", fight: "${ps.details?.fight}", short: "...", text: "..." } to CHAPTERS in story.js, and FIGHTS.${ps.details?.fight} (the plan's fights.${ps.details?.fight})` : ps.mechanic === "M6" ? `no talk step whose right choice sets flag "${ps.flag}"` : `no story step with flag "${ps.flag}" (${ps.mechanic}: ${ps.short})`);
    else found.push([ps.id, s.idx]);
    if (s) {
    if (s.type === "flag" && s.mechanic && String(s.mechanic).toUpperCase() !== ps.mechanic && !String(s.mechanic).startsWith(ps.mechanic + " ")) F(`step ${ps.id}`, `story step ${s.key} says mechanic "${s.mechanic}", the plan "${ps.mechanic}"`);
    if (s.type === "flag" && ps.flag && !setsFlag(ps.flag)) F(`step ${ps.id}`, `nothing in mechanics.js sets flag "${ps.flag}" (setFlag after the players' action)`);
    if (ps.needsTwo && s.type === "flag" && !/\btwoKeys\(|everyone\(\)\.length|players?\.length|playerCount|\.length\s*(===|<|<=|>=|>)\s*[12]\b/.test(mechSrc)) F(`step ${ps.id}`, `the plan says it needs two players with a solo way ("${ps.solo}") - mechanics.js has no player-count check (everyone().length) for the solo way`);
    }
    const d = ps.details ?? {};
    // M17: a melody of 8-10 notes, each note at most 3 times (user 2026-12-06: 4-6 notes was too easy)
    if (ps.mechanic === "M17") {
      const tunes = [...mechSrc.matchAll(/\b(?:const|let)\s+[A-Z0-9_]*TUNE[A-Z0-9_]*\s*=\s*\[([^\]]*)\]/g)].map((m) => m[1].split(",").map((x) => x.trim()).filter(Boolean));
      if (!tunes.length) F(`step ${ps.id} (M17)`, `no melody array (const TUNE = [...]) in the mechanics code`);
      for (const t of tunes) {
        const cnt = {}; t.forEach((x) => (cnt[x] = (cnt[x] ?? 0) + 1));
        const over = Object.entries(cnt).filter(([, c]) => c > 3).map(([k, c]) => `${k} x${c}`);
        if (t.length < 8 || t.length > 10) F(`step ${ps.id} (M17)`, `the melody has ${t.length} notes - it must have 8-10 (on 4-5 note buttons, notes repeat)`);
        if (over.length) F(`step ${ps.id} (M17)`, `a note repeats more than 3 times (${over.join(", ")})`);
        if (Object.keys(cnt).length < 4) F(`step ${ps.id} (M17)`, `the melody uses ${Object.keys(cnt).length} different notes - use 4-5 note buttons`);
      }
    }
    // M2: two keys near the plan's points
    if (ps.mechanic === "M2") {
      const keys = fixtures.filter((f) => /lever|pressure_plate|button/.test(bare(f.block)));
      for (const [j, p] of (d.points ?? []).entries()) { const xz = at(p); if (xz && !keys.some((f) => dxz([f.x, f.z], xz) <= 4)) F(`step ${ps.id} (M2)`, `no lever/plate/button within 4 blocks of key ${j + 1} (plan: ${p.site} ${p.dx} ${p.dz} = x ${xz[0]} z ${xz[1]})`); }
    }
    // M7: markers of one set near the plan's finds, a guard fight near one if planned
    if (ps.mechanic === "M7") {
      const sets = {}; for (const m of markers) (sets[m.set] ??= []).push(m);
      const fxz = (d.finds ?? []).map(at).filter(Boolean);
      const best = Object.entries(sets).map(([k, ms]) => [k, fxz.filter((p) => ms.some((m) => dxz([m.x, m.z], p) <= 5)).length]).sort((a, b) => b[1] - a[1])[0];
      if (!best || best[1] < fxz.length) F(`step ${ps.id} (M7)`, `${best?.[1] ?? 0} of ${fxz.length} finds have a marker within 5 blocks of the plan's place (MARKERS of one set: ${fxz.map((p) => p.join(" ")).join(", ")})`);
      if (d.guard) { const f = fights[d.guard]; if (!f) F(`step ${ps.id} (M7)`, `no FIGHTS.${d.guard} (the guard of a find)`); else if (f.center && !fxz.some((p) => dxz(p, f.center) <= 15)) F(`step ${ps.id} (M7)`, `fight ${d.guard} is not near any find (within 15 blocks)`); }
    }
    // M8: n targets, out of reach, 8+ from the line, bow before
    if (ps.mechanic === "M8") {
      const tg = fixtures.filter((f) => /target/.test(bare(f.block)));
      if (tg.length < (d.n ?? 3)) F(`step ${ps.id} (M8)`, `${tg.length} target blocks, the plan asks for ${d.n ?? 3}`);
      const line = at(d.line);
      for (const t of tg) {
        const nr = nearReach?.("start", t.x, t.y, t.z, 2, 2) || nearReach?.("all", t.x, t.y, t.z, 2, 2);
        if (nr) F(`step ${ps.id} (M8)`, `target ${t.id} (${t.x} ${t.y} ${t.z}) can be reached on foot (a player can stand at ${nr.join(" ")}) - over water or on a post 8+ from the shore`);
        if (line && dxz([t.x, t.z], line) < 8) F(`step ${ps.id} (M8)`, `target ${t.id} is ${dxz([t.x, t.z], line).toFixed(1)} blocks from the shooting line - 8+`);
      }
      const hasBow = (r) => [...(r?.items ?? [])].some((it) => /(^|:)bow$/.test(Array.isArray(it) ? it[1] : it.id ?? ""));
      if (s && !hasBow(story.KIT) && !steps.filter((x) => x.idx < s.idx && x.reward).some((x) => hasBow(story.REWARDS?.[x.reward]))) F(`step ${ps.id} (M8)`, "nobody has a bow when the targets step starts (KIT or an EARLIER step's reward)");
    }
    // every plan riddle (also side ones) is a talk step with choices whose right button is the answer
    //   (2026-12-06 Khavroshechka: the side riddle was only printed in an NPC text, nothing to answer)
    if (ps === (P.steps ?? [])[0]) {
      const allChoices = []; const walk = (o, d = 0) => { if (!o || typeof o !== "object" || d > 8) return; if (Array.isArray(o.choices)) allChoices.push(o.choices); for (const v of Object.values(o)) walk(v, d + 1); };
      walk(story);
      for (const r of P.riddles ?? []) if (r.answer && !allChoices.some((ch) => ch.some((c) => !c.wrong && low(c.button ?? "").includes(low(r.answer))) && ch.some((c) => c.wrong))) F(`riddle ${r.id}`, `no talk step with choices answers it (right button "${r.answer}" + wrong ones) - a riddle only printed in a text cannot be answered`);
    }
    // M6: the riddle as planned
    if (ps.mechanic === "M6") {
      const r = riddleById[d.riddle];
      if (r && s?.type === "talk") {
        const ch = s.choices ?? [], right = ch.filter((c) => !c.wrong);
        if (right.length !== 1 || ch.filter((c) => c.wrong).length < 2) F(`riddle ${r.id}`, `the talk step needs one right and 2+ wrong choices (now ${right.length} right, ${ch.length - right.length} wrong)`);
        if (right[0] && low(right[0].button) !== low(r.answer) && !low(right[0].button).includes(low(r.answer))) F(`riddle ${r.id}`, `the right button is "${right[0].button}", the plan's answer is "${r.answer}"`);
        const said = [s.text, ...Object.values(story.TALK?.[s.npc] ?? {}).map((t) => t?.text)].join(" ");
        if (low(r.answer).length >= 3 && new RegExp(`(^|[^а-яa-z])${low(r.answer)}([^а-яa-z]|$)`).test(low(said))) F(`riddle ${r.id}`, `the answer "${r.answer}" is printed in the riddle's own text`);
      }
    }
    if (ps.mechanic === "M4" && s?.fight) {
      const pf = (P.fights ?? {})[d.fight], wf = fights[s.fight];
      if (pf && wf && (wf.waves ?? []).length < (pf.waves ?? []).length) F(`fight ${d.fight}`, `${(wf.waves ?? []).length} wave(s), the plan has ${(pf.waves ?? []).length}`);
    }
  }
  if (found.some(([, i], j) => j && i < found[j - 1][1])) F("steps", `the story's steps are not in the plan's order: ${found.slice().sort((a, b) => a[1] - b[1]).map(([k]) => k).join(" → ")} (plan: ${found.map(([k]) => k).join(" → ")})`);

  // ── fights: ids, mob kinds and names, arenas ──
  for (const [k, pf] of Object.entries(P.fights ?? {})) {
    const wf = fights[k];
    if (!wf) { F(`fight ${k}`, `story.js FIGHTS has no "${k}" - keep the plan's fight ids`); continue; }
    const want = new Set((pf.waves ?? []).flat().map((m) => bare(m.type)));
    const got = new Set([...(wf.waves ?? []).flat(), ...(wf.boss ? [wf.boss] : [])].map((m) => bare(m.type)));
    const miss = [...want].filter((t) => !got.has(t));
    if (miss.length) F(`fight ${k}`, `no ${miss.join(", ")} in its waves (the plan's monsters)`);
    for (const m of (pf.waves ?? []).flat()) if (m.name && ![...(wf.waves ?? []).flat(), wf.boss].some((x) => x && bare(x.type) === bare(m.type) && low(x.name).includes(low(m.name)))) warn(`plan fight ${k}: no ${m.type} named «${m.name}»`);
    if (pf.boss && !wf.boss) F(`fight ${k}`, `the plan has a boss (${pf.boss.name}), FIGHTS.${k} has none`);
    if (pf.arena?.closes && !wf.arena?.barrier) F(`fight ${k}`, "the plan's arena closes behind the team - FIGHTS entry needs arena.barrier");
    const s = PS[pf.site];
    if (s && wf.center && dxz(wf.center, [s.x, s.z]) > s.r + 8) F(`fight ${k}`, `center ${wf.center.join(" ")} is not at its plan site ${pf.site}`);
    // the engine compares plain distance (Math.hypot <= radius); a huge radius starts the fight anywhere and never pauses it (2026-12-06: radius 225 "because it is squared")
    if (Number.isFinite(wf.radius) && s && wf.radius > s.r + 20) F(`fight ${k}`, `radius ${wf.radius} - it is a plain distance in blocks (not squared): the fight would start wherever the players are. Use about the site's size (${s.r}..${s.r + 10})`);
    if (pf.trigger === "manual" && !new RegExp(`startFight\\(\\s*["'\`]${k}["'\`]`).test(mechSrc) && wf.trigger === "manual") F(`fight ${k}`, `nothing starts it (startFight("${k}") in mechanics.js)`);
  }

  // ── twist: a barrier with the twist's flag near its site, and something sets the flag ──
  const T = P.twist;
  if (T?.flag) {
    const tb = Object.entries(barriers).map(([id, b]) => ({ ...b, id })).filter((b) => b.openFlag === T.flag);
    const viaCode = new RegExp(`["'\`]${T.flag}["'\`]`).test(mechSrc) && /setBlock\(|setType\(|fill\(|openBarrier/.test(mechSrc);
    if (!tb.length && !viaCode) F("twist", `no barrier with openFlag "${T.flag}" (the plan's change: ${T.change})`);
    if (!setsFlag(T.flag)) F("twist", `nothing sets flag "${T.flag}" - the twist never happens`);
    const s = PS[T.site];
    if (s && tb.length && !tb.some((b) => centre(b) && dxz(centre(b), [s.x, s.z]) <= s.r + 6)) F("twist", `its barriers are not at the plan's site ${T.site} (x ${s.x} z ${s.z}, r ${s.r}): ${tb.map((b) => centre(b) ? `${b.id ?? "?"} at ${centre(b).map(Math.round).join(" ")} (${Math.round(dxz(centre(b), [s.x, s.z]))} blocks from its centre)` : `${b.id ?? "?"}`).join(", ")} - a barrier the twist opens stands within r + 6 of the site`);
  }

  // ── side quests ──
  for (const q of P.side ?? []) {
    const ws = (story.SIDE ?? []).find((x) => x.id === q.id) ?? (story.SIDE ?? []).find((x) => x.type === q.type);
    if (!ws) { F(`side ${q.id}`, `story.js SIDE has no ${q.type} quest "${q.id}"`); continue; }
    if (q.type === "collect") {
      const ms = markers.filter((m) => m.set === ws.set);
      if ((ws.n ?? 0) < q.n || ms.length < q.n) F(`side ${q.id}`, `n ${ws.n}, ${ms.length} markers of set "${ws.set}" - the plan asks for ${q.n}`);
      const fxz = (q.finds ?? []).map(at).filter(Boolean);
      const near = fxz.filter((p) => ms.some((m) => dxz([m.x, m.z], p) <= 5)).length;
      if (near < fxz.length) F(`side ${q.id}`, `${near} of ${fxz.length} finds have a marker within 5 blocks of the plan's place`);
    }
  }

  // ── finale: the world changes (barriers with the flag, solid blocks, near the site), something sets the flag ──
  const C = P.finale?.change;
  if (C?.flag) {
    const fb = Object.entries(barriers).map(([id, b]) => ({ ...b, id })).filter((b) => b.openFlag === C.flag);
    const solid = fb.filter((b) => !/^(air|cave_air)$/.test(bare(b.openBlock ?? "air")));
    const n0 = cells(solid.length ? solid : fb);
    if (n0 < Math.min(C.blocks ?? 40, 200) * 0.6) F("finale", `the change "${C.flag}" moves ${n0} blocks - the plan says ~${C.blocks} (${C.what})`);
    if (!setsFlag(C.flag) && !steps.some((s) => s.flag === C.flag)) F("finale", `nothing sets flag "${C.flag}"`);
    const s = PS[C.site];
    if (s && fb.length && !fb.some((b) => centre(b) && dxz(centre(b), [s.x, s.z]) <= s.r + 6)) F("finale", `its barriers are not at the plan's site ${C.site} (x ${s.x} z ${s.z}, r ${s.r}): ${fb.map((b) => centre(b) ? `${b.id ?? "?"} at ${centre(b).map(Math.round).join(" ")} (${Math.round(dxz(centre(b), [s.x, s.z]))} blocks from its centre)` : `${b.id ?? "?"}`).join(", ")} - a barrier the finale opens stands within r + 6 of the site`);
  }

  if (!n) ok(`plan: ${Object.keys(PS).length} sites, ${(P.steps ?? []).length} steps, ${Object.keys(P.fights ?? {}).length} fights, twist, side, finale as planned`);
}
