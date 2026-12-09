// v6 (2026-12-06): the bench's fixed sheet («Теремок») checked by meaning, not by words, and the playthrough
// script checked for moves a player could not make. Called by lint.mjs after checkV5 with the content-check context.
// Why: after a context compaction a sheet item was dropped in 31 % of the cases (DEEP-ANALYSIS D2/D3); M7 "only in a comment";
// 2026-12-06 a PASS world gave the bow only AFTER the target step (the playthrough's `arrow` hid it).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";
import { checkPlan } from "./plancheck.mjs"; // v7: the world against the planner's PLAN.json

export function checkSheet(pack, root, ctx, { fail, warn, ok }) {
  if (!ctx?.story?.CHAPTERS) return;
  const { geo, st, story, walker3D } = ctx;
  const id = basename(pack).replace(/_bp$/, "");
  // v7: step modules (scripts/step_*.js, imported by mechanics.js) count as mechanics code too
  const mechSrc = ["mechanics.js", ...readdirSync(join(pack, "scripts")).filter((f) => /^step_\w+\.js$/.test(f))].map((f) => { const p = join(pack, "scripts", f); return existsSync(p) ? readFileSync(p, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "") : ""; }).join("\n");
  let n = 0;
  const SHEET = id === "terem"; // the bench's sheet; the playthrough checks below apply to every world (also the QUICKSTART sample)
  const F = (item, m) => SHEET && (n++, fail(`sheet ${item}: ${m}`));
  const steps = story.CHAPTERS.flatMap((ch, ci) => ch.steps.map((s, si) => ({ ...s, key: `${ci}.${si}`, idx: si })));
  const byMech = (k) => steps.find((s) => String(s.mechanic ?? "").toUpperCase() === k);
  const barriers = st?.BARRIERS ?? {}, markers = st?.MARKERS ?? [], fixtures = st?.FIXTURES ?? [], fights = story.FIGHTS ?? {};
  const bare = (b) => String(b ?? "").replace(/^minecraft:/, "");
  const boxes = (b) => (b?.boxes ?? []).map(([a, c]) => [Math.min(a.x, c.x), Math.max(a.x, c.x), Math.min(a.y, c.y), Math.max(a.y, c.y), Math.min(a.z, c.z), Math.max(a.z, c.z)]);
  const centre = (b) => { const bx = boxes(b); if (!bx.length) return undefined; const [x0, x1, , , z0, z1] = bx[0]; return [(x0 + x1) / 2, (z0 + z1) / 2]; };
  const dxz = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const choiceFlags = new Set(story.CHAPTERS.flatMap((ch) => ch.steps.flatMap((s) => (s.choices ?? []).map((c) => c.flag).filter(Boolean))));
  const setsFlag = (f) => choiceFlags.has(f) || new RegExp(`setFlag\\(\\s*["'\`]${f}["'\`]`).test(mechSrc);
  const mobsOf = (f) => [...(f?.waves ?? []).flat(), ...(f?.boss ? [f.boss] : [])];
  const isSpiderFight = (f) => mobsOf(f).some((m) => /spider/.test(m.type ?? ""));
  const camp = story.CAMPS?.[0]?.pos;
  const li = camp ? geo.landIndex(Math.floor(camp.x)) : 0;
  // walking from the camp: with every barrier open (could a player ever get there) and as the world starts
  const reach = {};
  const reachable = (mode) => {
    if (reach[mode] || !camp || !walker3D) return reach[mode];
    const W = walker3D(li, mode === "all" ? true : mode);
    const [sx, sz] = [Math.floor(camp.x), Math.floor(camp.z)];
    const sy = W.spots(sx, sz, Math.floor(camp.y))[0];
    if (sy === undefined) return undefined;
    const r = W.flood3([sx, sy, sz], () => false);
    const cols = new Map();
    for (const k of r.seen.keys()) { const [x, y, z] = k.split(",").map(Number); const c = `${x},${z}`; cols.set(c, [...(cols.get(c) ?? []), y]); }
    return (reach[mode] = { W, cols, has: (x, y, z, dy = 1) => (cols.get(`${x},${z}`) ?? []).some((yy) => Math.abs(yy - y) <= dy) });
  };
  const nearReach = (mode, x, y, z, r, dy, dryOnly = true) => {
    const R = reachable(mode); if (!R) return undefined;
    const g = ctx.gridOf(li, mode === "all" ? true : mode);
    const dry = (xx, zz) => (R.cols.get(`${xx},${zz}`) ?? []).some((yy) => Math.abs(yy - y) <= dy && (!dryOnly || g.vox[g.idx(xx, yy, zz)] === 0));
    for (let ddx = -r; ddx <= r; ddx++) for (let ddz = -r; ddz <= r; ddz++) if (Math.hypot(ddx, ddz) <= r && dry(x + ddx, z + ddz)) return [x + ddx, z + ddz];
    return null;
  };

  // ── one land ──
  if ((geo.LANDS ?? []).length !== 1) F("SIZE", `map.js has ${(geo.LANDS ?? []).length} lands - the sheet asks for one region, one land`);

  // ── the order of the sheet's main steps ──
  const want = ["M7", "M6", "M8", "M2", "FIGHT"];
  const riddleStep = steps.find((s) => s.type === "talk" && (s.choices ?? []).length);
  const pos = { M7: byMech("M7")?.idx, M6: (byMech("M6") ?? riddleStep)?.idx, M8: byMech("M8")?.idx, M2: byMech("M2")?.idx, FIGHT: steps.find((s) => s.type === "fight")?.idx };
  const missing = want.filter((k) => pos[k] === undefined);
  if (missing.length) F("steps", `no main step for ${missing.join(", ")} (a step needs mechanic: "M<n>"; the fight is a type: "fight" step) - every numbered item of the sheet is a main step`);
  const order = want.filter((k) => pos[k] !== undefined);
  if (order.some((k, i) => i && pos[k] < pos[order[i - 1]])) F("steps", `the main steps are not in the sheet's order (${want.join(" → ")}): now ${order.slice().sort((a, b) => pos[a] - pos[b]).join(" → ")}`);

  // ── 1. M7: 3 logs, one guarded by spiders ──
  const s7 = byMech("M7");
  if (s7) {
    const sets = {}; for (const m of markers) (sets[m.set] ??= []).push(m);
    const logSet = Object.entries(sets).find(([k, ms]) => ms.length >= 3 && !(story.SIDE ?? []).some((q) => q.set === k));
    const ownCounter = s7.flag && setsFlag(s7.flag) && /Math\.hypot|\.location\b|dist2/.test(mechSrc);
    if (!logSet && !ownCounter) F("1 (M7)", `no 3 markers for the logs (MARKERS with one set, 3 entries) and no code in mechanics.js that sets flag "${s7.flag}" when players reach them`);
    if (s7.flag && !setsFlag(s7.flag) && !/\.got\b|got\[/.test(mechSrc)) F("1 (M7)", `nothing in mechanics.js sets flag "${s7.flag}" (count the found logs with state().got and setFlag when all 3 are found)`);
    const spiders = Object.entries(fights).filter(([, f]) => isSpiderFight(f));
    if (!spiders.length && !/["'`](minecraft:)?(cave_)?spider["'`]/.test(mechSrc)) F("1 (M7)", "no spiders guard a log - add a FIGHTS entry with spider waves (trigger \"manual\") and start it from mechanics.js when someone comes near that log");
    else if (logSet && spiders.length && !spiders.some(([, f]) => f.center && logSet[1].some((m) => dxz([m.x, m.z], f.center) <= 15)))
      F("1 (M7)", `the spider fight (${spiders.map(([k]) => k).join(", ")}) is not near any log marker (within 15 blocks) - its center must be at the guarded log`);
    if (spiders.length && !spiders.some(([k, f]) => f.trigger !== "manual" || new RegExp(`startFight\\(\\s*["'\`]${k}["'\`]`).test(mechSrc)))
      F("1 (M7)", `nothing starts the spider fight ${spiders[0][0]} - call startFight("${spiders[0][0]}") in mechanics.js when a player comes near the guarded log`);
  }

  // ── 2. M6: the frog's riddle opens the door ──
  if (!riddleStep) F("2 (M6)", "no talk step with choices (the riddle): choices: [{ button, wrong }, { button, flag }, { button, wrong }]");
  let doorC;
  if (riddleStep) {
    const ch = riddleStep.choices, right = ch.filter((c) => !c.wrong), wrong = ch.filter((c) => c.wrong);
    if (ch.length < 3 || right.length !== 1 || wrong.length < 2) F("2 (M6)", `the riddle needs 3+ answers: exactly one right (no wrong:) and at least two wrong ones (with wrong: "hint") - now ${ch.length} answers, ${right.length} right, ${wrong.length} wrong`);
    const f = right[0]?.flag;
    const door = Object.entries(barriers).find(([, b]) => f && b.openFlag === f) ?? (riddleStep.barrier ? [riddleStep.barrier, barriers[riddleStep.barrier]] : undefined);
    if (!door?.[1]) F("2 (M6)", `the right answer opens no door: give the step barrier: "<id>" or the right choice a flag that is a barrier's openFlag - the riddle must open the teremok's door (a barrier in the doorway)`);
    else doorC = centre(door[1]);
    const ans = (right[0]?.button ?? "").toLowerCase().trim();
    const said = [riddleStep.text, ...Object.values(story.TALK?.[riddleStep.npc] ?? {}).map((t) => t?.text)].filter(Boolean).join(" ").toLowerCase().replace(/§./g, "");
    if (ans.length >= 3 && new RegExp(`(^|[^а-яё\\w])${ans.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^а-яё\\w]|$)`, "i").test(said))
      F("2 (M6)", `the answer "${right[0].button}" is printed in the riddle's own text (step text or TALK.${riddleStep.npc}) - players must guess it, not read it`);
  }

  // ── 3. M8: 3 targets players cannot walk to, a bow for everyone BEFORE the step ──
  const s8 = byMech("M8");
  if (s8) {
    const targets = fixtures.filter((f) => /target/.test(bare(f.block)));
    if (targets.length < 3) F("3 (M8)", `${targets.length} target block(s) in FIXTURES - the sheet asks for 3 targets (fixture(..., "minecraft:target", ...))`);
    for (const t of targets) {
      const nr = nearReach("start", t.x, t.y, t.z, 2, 2) || nearReach("all", t.x, t.y, t.z, 2, 2);
      if (nr) F("3 (M8)", `target ${t.id} (${t.x} ${t.y} ${t.z}) can be reached on foot (a player can stand at ${nr.join(" ")}) - the sheet wants targets players cannot walk to: put them over water or on posts 8+ blocks from the shore`);
    }
    const hasBow = (r) => [...(r?.items ?? []), ...(r?.armor ?? [])].some((it) => /(^|:)bow$/.test(Array.isArray(it) ? it[1] : it.id ?? ""));
    const before = steps.filter((s) => s.idx < s8.idx && s.reward).map((s) => s.reward);
    if (!hasBow(story.KIT) && !before.some((r) => hasBow(story.REWARDS?.[r])))
      F("3 (M8)", `nobody has a bow when step ${s8.key} (targets) starts: a step's reward is given when the step ENDS, so a bow as the reward of ${s8.key} comes too late - put the bow (with ["infinity", 1]) and arrows in KIT, or in the reward of an earlier step`);
  }

  // ── 4. M2: two levers on different sides, solo way ──
  const s2 = byMech("M2");
  if (s2) {
    const levers = fixtures.filter((f) => /lever/.test(bare(f.block)));
    const far = levers.some((a) => levers.some((b) => dxz([a.x, a.z], [b.x, b.z]) >= 6));
    if (levers.length < 2 || !far) F("4 (M2)", `the sheet asks for two levers on different sides of the teremok (6+ blocks apart) - FIXTURES has ${levers.length} lever(s)${levers.length >= 2 ? " closer than 6 blocks" : ""}`);
    if (!/everyone\(\)\.length/.test(mechSrc)) F("4 (M2)", "no solo way in mechanics.js: when everyone().length === 1, one lever must be enough (or the window longer)");
    if (levers.length >= 2) {
      const d = Math.max(...levers.flatMap((a) => levers.map((b) => dxz([a.x, a.z], [b.x, b.z]))));
      const need = Math.ceil((1.5 * d) / 4.3);
      const w = [...mechSrc.matchAll(/\b(?:const|let)\s+\w*(?:WIN|win|Win)\w*\s*=\s*(\d+)(\s*\*\s*20)?/g)].map((m) => (m[2] ? +m[1] : +m[1] > 400 ? +m[1] / 1000 : +m[1] > 40 ? +m[1] / 20 : +m[1]));
      if (w.length && Math.max(...w) < need) warn(`sheet 4 (M2): the window looks like ${Math.max(...w)} s, but walking ${d.toFixed(0)} blocks between the levers takes ${(d / 4.3).toFixed(0)} s - the sheet asks for at least 1.5 × (${need} s)`);
    }
  }

  // ── payoff first (the twist must not be the new terem): M19 = barriers with one openFlag and a solid openBlock, 60+ blocks,
  //    where the old teremok stood. A main step marked M19 names the flag; otherwise the biggest such group (v3 worlds did it
  //    after the fight without a step of its own).
  const riddleFlags = new Set((riddleStep?.choices ?? []).map((c) => c.flag).filter(Boolean));
  const cellsOf = (bs) => bs.reduce((a, b) => a + boxes(b).reduce((t, [x0, x1, y0, y1, z0, z1]) => t + (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1), 0), 0);
  const groups = {};
  for (const b of Object.values(barriers)) if (b.openFlag && !riddleFlags.has(b.openFlag) && !/^(air|cave_air)$/.test(bare(b.openBlock ?? "air"))) (groups[b.openFlag] ??= []).push(b);
  const s19 = byMech("M19");
  const fightIdx = steps.find((s) => s.type === "fight")?.idx ?? 1e9;
  const early = new Set(steps.filter((s) => s.idx < fightIdx && s.flag).map((s) => s.flag));
  // a step marked M19: everything its flag changes (walls appear, or a cover over a ready terem disappears)
  const all19 = s19?.flag ? Object.values(barriers).filter((b) => b.openFlag === s19.flag) : [];
  const newFlag = all19.length ? s19.flag : Object.keys(groups).filter((k) => !early.has(k)).sort((x, y) => cellsOf(groups[y]) - cellsOf(groups[x]))[0];
  const nb = all19.length ? all19 : groups[newFlag] ?? [], nCells = cellsOf(nb);
  if (nCells < 60) F("payoff (M19)", `no new big terem: the biggest group of barriers that build something (one openFlag, a solid openBlock) is ${nCells} blocks${newFlag ? ` ("${newFlag}")` : ""} - the sheet asks for a new BIG terem on the ruins: 60+ blocks of walls and roof that appear after the fight`);
  else {
    if (!setsFlag(newFlag)) F("payoff (M19)", `nothing sets flag "${newFlag}" (mechanics.js setFlag, or a choice) - the new terem never appears`);
    if (doorC && !nb.some((b) => centre(b) && dxz(centre(b), doorC) <= 20)) F("payoff (M19)", `the new terem ("${newFlag}") does not stand where the old one was (within 20 blocks of the old door)`);
  }

  // ── twist: the bear breaks the teremok (a barrier near the door) ──
  const sFight0 = () => fights[steps.find((s) => s.type === "fight")?.fight];
  const twist = story.CHAPTERS[0]?.twist;
  const twistB = Object.entries(barriers).filter(([, b]) => b.openFlag && b.openFlag !== newFlag && !riddleFlags.has(b.openFlag) && !(sFight0()?.arena?.barrier === b));
  if (!twist) F("twist", "CHAPTERS[0] has no twist");
  // fixtures of the old teremok turned into rubble by mechanics.js (setBlock / setType) count too (a v3 world did that)
  const twistFix = doorC && /setBlock\(|setType\(|setPermutation\(/.test(mechSrc) && fixtures.some((f) => dxz([f.x, f.z], doorC) <= 12 && new RegExp(`["'\`]${f.group}["'\`]`).test(mechSrc) && f.group !== "levers" && !/lever|button|target/.test(bare(f.block)));
  if (!twistB.length && !twistFix) F("twist", "no barrier changes the world at the twist (a barrier with its own openFlag, set in mechanics.js: walls become air, rubble appears)");
  else if (twistB.length && !twistFix) {
    const flags = [...new Set(twistB.map(([, b]) => b.openFlag))];
    if (!flags.some(setsFlag)) F("twist", `nothing sets ${flags.map((f) => `"${f}"`).join(" or ")} (mechanics.js setFlag, or a choice) - the twist never happens`);
    if (doorC && !twistB.some(([, b]) => centre(b) && dxz(centre(b), doorC) <= 12)) F("twist", "the twist's barriers are not at the teremok (within 12 blocks of its door) - the teremok itself must turn into ruins");
  }

  // ── 5. M4: two waves of wolves (husk "Волк") and zombies, ring with one gap ──
  const sF = steps.find((s) => s.type === "fight"), fw = sF && fights[sF.fight];
  if (sF && fw) {
    const waves = fw.waves ?? [];
    if (waves.length < 2) F("5 (M4)", `fight ${sF.fight} has ${waves.length} wave(s) - the sheet asks for two`);
    const mobs = mobsOf(fw);
    if (!mobs.some((m) => /husk/.test(m.type ?? "") && /волк/i.test(m.name ?? ""))) F("5 (M4)", `fight ${sF.fight}: no husk named «Волк» (wolves are husks with name: "§8Волк")`);
    if (!mobs.some((m) => /zombie/.test(m.type ?? ""))) F("5 (M4)", `fight ${sF.fight}: no zombie wave`);
    if (!fw.arena?.barrier) F("5 (M4)", `fight ${sF.fight}: no arena.barrier - the ring's gap must close behind the team and open after the win`);
  }

  const armour = (r) => (r?.armor ?? []).some(([, a]) => /(chainmail|iron|golden|diamond|netherite)_/.test(a ?? ""));
  if (!Object.values(story.REWARDS ?? {}).some(armour)) F("payoff", "no reward gives armour better than leather (chainmail or iron: REWARDS.x.armor)");

  // ── side: 3 honey pots, one behind the riddle or guarded ──
  const side = (story.SIDE ?? []).find((q) => q.type === "collect");
  if (!side) F("side", "no collect side quest (3 honey pots)");
  else {
    const pots = markers.filter((m) => m.set === side.set);
    if ((side.n ?? 0) < 3 || pots.length < 3) F("side", `the honey quest needs n: 3 and 3 markers of set "${side.set}" (now n ${side.n}, ${pots.length} markers)`);
    const guarded = pots.filter((m) => Object.values(fights).some((f) => isSpiderFight(f) || f.trigger === "manual") && Object.values(fights).some((f) => f.center && dxz([m.x, m.z], f.center) <= 12 && f !== fw));
    // behind the riddle: next to its door and out of reach while the door is shut (the world as it starts)
    const locked = pots.filter((m) => doorC && dxz([m.x, m.z], doorC) <= 8 && reachable("start") && !nearReach("start", m.x, m.y, m.z, 1, 3, false));
    if (pots.length && !guarded.length && !locked.length && reachable("start")) F("side", `no honey pot is behind the riddle (none is unreachable at start and reachable once doors open) or near a guard fight - the sheet asks for at least one`);
  }

  if (SHEET && !n) ok(`sheet «Теремок»: steps in order, M7 logs + spider guard, riddle opens a door, ${fixtures.filter((f) => /target/.test(bare(f.block))).length} unreachable targets + bow before, levers + solo, twist at the teremok, wolves fight, new terem, armour, honey side`);

  // v7: the world against the plan (PLAN.json in the project root), when there is one
  try { checkPlan(pack, root, ctx, { fail, warn, ok }, { nearReach, reachable, setsFlag, mechSrc }); } catch (e) { warn(`plan checks could not run: ${e.message}`); }

  // ── the playthrough: every move must be a place a player can stand on and walk to ──
  const pt = join(root, "tools", `${id}-playthrough.sh`);
  if (!existsSync(pt) || !reachable("all")) return;
  const PLANJ = (() => { try { const pp = join(root, "PLAN.json"); return existsSync(pp) ? JSON.parse(readFileSync(pp, "utf8")) : null; } catch { return null; } })();
  let m = 0;
  const RA = reachable("all"), RS = reachable("start") ?? RA;
  const R = { has: (...a) => RA.has(...a) || RS.has(...a), cols: { get: (k) => { const v = [...(RA.cols.get(k) ?? []), ...(RS.cols.get(k) ?? [])]; return v.length ? v : undefined; } } };
  const JUMPS = [];
  readFileSync(pt, "utf8").split("\n").forEach((l, i) => {
    const code = l.replace(/#.*$/, "");
    if (/\bdbg\.sh\b[^;\n]*\s(flag|set|next|skip|win)\b|\bmc\.sh\b[^;\n]*\s(setblock|fill|give|clone|structure)\b|send-command\s+(setblock|fill|give)/.test(code)) {
      m++; fail(`playthrough line ${i + 1}: \`${code.trim().slice(0, 60)}\` changes the game by hand - the playthrough must play like a player (talk, answer, walk, press, arrow, winfight)`);
    }
    // an arrow aims at a target or a pot: play.sh drops it down the column over x z, so the y does not matter (koschei's pots at
    // -56 aimed at -57, terem's targets aimed 2 above - all hit), but a column with no target or pot hits nothing. The bench
    // moves a miss of 1 block aside to the target.
    for (const mm of code.matchAll(/(?:^|[;&|]\s*|\s)arrow\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)/g)) {
      const [x, y, z] = [+mm[1], +mm[2], +mm[3]];
      const shoot = fixtures.filter((f) => /(^|:)target$|decorated_pot/.test(f.block ?? ""));
      if (!shoot.length || shoot.some((f) => f.x === x && f.z === z)) continue;
      const nb = shoot.map((f) => [f, Math.max(Math.abs(f.x - x), Math.abs(f.z - z)) * 4 + Math.abs(f.y - y)]).sort((a, b) => a[1] - b[1])[0][0];
      m++; fail(`playthrough line ${i + 1}: \`arrow ${x} ${y} ${z}\` - no target or pot there (the arrow drops down the column over ${x} ${z}); the nearest is ${nb.id} at ${nb.x} ${nb.y} ${nb.z} (aim at its own block: \`arrow ${nb.x} ${nb.y} ${nb.z}\`)`);
    }
    for (const mm of code.matchAll(/(?:^|[;&|]\s*|\s)(walk|tpto|stand)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)/g)) {
      const [x, y, z] = [+mm[2], +mm[3], +mm[4]];
      if (R.has(x, y, z, 2)) continue;
      // a jump: stepping stones (M11) are not walked to. A spot players can stand on, up to 4 blocks across and at most 1 up
      // from where they walk or from a stone before it (2026-12-08 bremen: the bridge's three stones failed every gate)
      const canStand = RA.W?.stand?.(x, y, z) || RS.W?.stand?.(x, y, z);
      const jumpable = (xx, yy, zz) => Math.max(Math.abs(xx - x), Math.abs(zz - z)) <= 4 && y - yy <= 1 && yy - y <= 3;
      let fromWalk = false;
      for (let ddx = -4; ddx <= 4 && !fromWalk; ddx++) for (let ddz = -4; ddz <= 4 && !fromWalk; ddz++)
        fromWalk = (R.cols.get(`${x + ddx},${z + ddz}`) ?? []).some((yy) => jumpable(x + ddx, yy, z + ddz));
      if (canStand && (fromWalk || JUMPS.some(([a, b, c]) => jumpable(a, b, c)))) { JUMPS.push([x, y, z]); continue; }
      // a spot players could stand on, but too high above everything they reach to jump onto: the blocks are wrong, not the
      // script's numbers (2026-12-08 bremen: structures.js built the stones 3 above the bank; the step agent, who may not edit
      // structures.js, spent 50 minutes trying other y values in the playthrough)
      // y may be off by one (inside the stone or on its block): the spot on this column players would stand on
      const W = RA.W ?? RS.W, sy = canStand ? y : [y + 1, y - 1, y + 2, y - 2].find((yy) => W?.stand?.(x, yy, z));
      if (sy !== undefined && !R.has(x, sy, z, 0)) {
        let best, level = false;
        for (let ddx = -4; ddx <= 4; ddx++) for (let ddz = -4; ddz <= 4; ddz++)
          for (const yy of R.cols.get(`${x + ddx},${z + ddz}`) ?? []) {
            if (yy >= sy - 1) level = true;
            else if (!best || yy > best[1]) best = [x + ddx, yy, z + ddz];
          }
        if (best && !level && !JUMPS.some(([a, b, c]) => jumpable(a, b, c))) {
          // players may get up there with the movement kit (M36: wind charge, slime, bubble lift, pearl): the bot can't throw, it
          // teleports (03 M36). 2026-12-09 wordless koschei: the vault step walked up the oak's wind-charge ledges, this line sent
          // it to the structures stage, which built a staircase round the oak for 30 minutes.
          if (/\bM36\b|wind_charge|ender_pearl/.test(JSON.stringify(PLANJ ?? {}))) {
            m++; fail(`playthrough line ${i + 1}: \`${mm[1]} ${x} ${y} ${z}\` - ${sy - best[1]} blocks above the highest spot players walk to within 4 blocks (${best.join(" ")}). If players get up there with the movement kit of the plan (M36: wind charge, slime pad, bubble lift, pearl), write \`tpto ${x} ${y} ${z}\` - the bot can't throw (03 M36) - and do not build stairs that make the kit useless. With no kit there, lower the blocks or add steps 1 block apart (structures)`);
            continue;
          }
          m++; fail(`playthrough line ${i + 1}: \`${mm[1]} ${x} ${y} ${z}\` - too high to jump onto: a player would stand on these blocks at y ${sy}, ${sy - best[1]} blocks above the highest spot players reach within 4 blocks (${best.join(" ")}), and a jump goes 1 block up at most. Other numbers in the script will not help - the blocks are too high: lower them (structures.js builds stepping stones and ledges; siteY() is where players stand, not the ground block) so players stand on them at most 1 above y ${best[1]}, then walk/stand at the new height`);
          continue;
        }
      }
      const ys = R.cols.get(`${x},${z}`);
      // the same column first (2026-12-09: 35 gate lines in staged runs gave the terrain's y under a building's floor 4 up)
      let near; for (let r = 0; r <= 3 && !near; r++) for (let ddx = -r; ddx <= r && !near; ddx++) for (let ddz = -r; ddz <= r && !near; ddz++) { if (Math.max(Math.abs(ddx), Math.abs(ddz)) !== r) continue; const yy = (R.cols.get(`${x + ddx},${z + ddz}`) ?? []).filter((v) => r || v !== y).sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0]; if (yy !== undefined && Math.abs(yy - y) <= (r ? 3 : 5)) near = `${x + ddx} ${yy} ${z + ddz}`; }
      m++; fail(`playthrough line ${i + 1}: \`${mm[1]} ${x} ${y} ${z}\` - no player can stand there and walk there from the camp${ys ? ` at y ${y} (people stand in that column at y ${[...new Set(ys)].slice(0, 3).join(", ")})` : " (it is inside a block, in the air, or cut off)"}${near ? `; the nearest spot players reach is ${near}` : ""}. Arguments are x y z (y = the height of the feet)`);
    }
  });
  if (!m) ok("playthrough: every walk/tpto/stand target is a spot players can walk to from the camp, nothing is changed by hand");
}
