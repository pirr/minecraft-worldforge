#!/usr/bin/env node
// v7 (2026-12-06): lint for the planner's machine-readable plan (PLAN.json, schema in PLAN-SCHEMA.md).
//   node planlint.mjs PLAN.json [SHEET.txt]     -> FAIL/warn/ok lines, last line "PLANLINT PASS" or "PLANLINT FAIL: n"
// Checks: schema and references, mechanics from the catalog, >= 2 steps need two players and each has a solo way,
// fights by the rules for children, riddles (answer not in the text, not a name from the story, 2 wrong ones),
// places fit on the land (one land, |z|+r <= 50, no overlaps), M2/M7/M8 details, every sheet item is covered.
// Variety is warned, never failed (a threshold would become a ceiling).
import { readFileSync, existsSync } from "node:fs";

const [planPath, sheetPath] = process.argv.slice(2);
const SHEET_TEXT = sheetPath && existsSync(sheetPath) ? readFileSync(sheetPath, "utf8") : "";
let fails = 0, warns = 0;
const fail = (m) => { fails++; console.log(`FAIL ${m}`); };
const warn = (m) => { warns++; console.log(`warn ${m}`); };
const ok = (m) => console.log(`ok   ${m}`);
let P;
try { P = JSON.parse(readFileSync(planPath, "utf8").replace(/^\s*\/\/.*$/gm, "")); }
catch (e) { console.log(`FAIL ${planPath} is not valid JSON: ${e.message}`); console.log("PLANLINT FAIL: 1"); process.exit(1); }

// texts are Russian: other scripts (Chinese, Korean, Japanese, Thai, Arabic...) are a model glitch (2026-12-06 terem r3: "重要的" in the twist)
{ const bad = [...JSON.stringify(P).matchAll(/[\u0590-\u08FF\u0E00-\u0E7F\u1100-\u11FF\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]+/g)].map((m) => m[0]);
  if (bad.length) fail(`text in another script (not Russian): ${[...new Set(bad)].slice(0, 5).join(", ")} - write it in Russian`); }
const MECH = new Set(Array.from({ length: 36 }, (_, i) => `M${i + 1}`));
const FAMILY = { M1: "EXPLORE", M2: "COOP", M3: "FIGHT", M4: "FIGHT", M5: "PUZZLE", M6: "PUZZLE", M7: "EXPLORE", M8: "FIGHT", M9: "COOP",
  M10: "MOVE", M11: "MOVE", M12: "PUZZLE", M13: "COOP", M14: "COOP", M15: "COOP", M16: "COOP", M17: "PUZZLE", M18: "STORY", M19: "STORY",
  M20: "STORY", M21: "MOVE", M22: "STORY", M23: "MOVE", M24: "EXPLORE", M25: "STORY", M26: "EXPLORE", M27: "COOP", M28: "PUZZLE", M29: "EXPLORE", M30: "EXPLORE",
  M31: "EXPLORE", M32: "PUZZLE", M33: "EXPLORE", M34: "PUZZLE", M35: "PUZZLE", M36: "MOVE" };
const MOBS = new Set(["zombie", "husk", "drowned", "skeleton", "stray", "spider", "cave_spider", "witch", "slime", "zombie_villager",
  "bogged", "breeze", "pillager", "magma_cube", "silverfish"]);   // 2026-12-08: the last five added - worlds had only zombies, skeletons, spiders and a witch
// the monsters every world had (2026-12-08 bremen: "мобы опять одни и те же") - a plan needs others too (07 "Variety")
// who a character is in the game (plan npcs.<id>.mob): vanilla mobs that stand still and never hit back when hit
// (nativetest npcmob_*, 2026-12-08; bee and wandering_trader hurt the player, hostile mobs are not characters)
const NPC_MOBS = new Set(["npc", "villager_v2", "cat", "ocelot", "fox", "wolf", "parrot", "chicken", "cow", "mooshroom", "pig", "sheep", "rabbit", "donkey", "horse", "goat", "llama", "panda", "polar_bear", "frog", "turtle", "axolotl", "allay", "iron_golem", "snow_golem", "armadillo", "camel", "sniffer"]);
const USUAL = new Set(["zombie", "husk", "drowned", "skeleton", "stray", "spider", "cave_spider", "witch"]);   // 30 plans to 2026-12-08 used only these and slime
const BAD_MOBS = /vindicator|ravager|evoker|warden|wither|piglin|creeper|enderman|phantom|blaze|ghast|hoglin|zoglin|vex|guardian/;
const ID = /^[a-z][a-z0-9_]{0,23}$/;
const str = (v, n = 1) => typeof v === "string" && v.trim().length >= n;
const num = (v) => typeof v === "number" && Number.isFinite(v);
const low = (s) => String(s ?? "").toLowerCase().replace(/ё/g, "е").replace(/§./g, "");
const words = (s) => low(s).match(/[a-zа-я0-9]+/g) ?? [];

// ── world and land ──
const W = P.world ?? {};
if (!str(W.title)) fail("world.title is missing");
if (!str(W.pitch, 30)) fail("world.pitch: write 2 sentences (who the players are, what they do, why)");
const L = W.land ?? {};
const STYLES = ["meadow", "forest", "birch", "swamp", "taiga", "snow", "desert", "badlands", "ash", "cherry"];
if (!STYLES.includes(L.style)) fail(`world.land.style "${L.style}" is not one of ${STYLES.join(", ")}`);
if (!num(L.x0) || !num(L.x1) || L.x1 - L.x0 < 96 || L.x1 - L.x0 > 200) fail(`world.land: x0..x1 must be numbers 96-200 apart (one land of one region), now ${L.x0}..${L.x1}`);
if (!Array.isArray(W.palette) || new Set(W.palette).size < 5) warn(`world.palette: ${new Set(W.palette ?? []).size} blocks - 5+ different blocks make the places look different`);

// ── sites ──
const S = P.sites ?? {};
const sites = Object.entries(S);
if (!S.camp) fail("sites.camp is missing (the players' start)");
if (sites.length < 4) fail(`${sites.length} sites - a plan needs 4+ different places (camp + places of the steps)`);
for (const [k, s] of sites) {
  if (!ID.test(k)) fail(`site id "${k}": lower-case latin, digits, _ (max 24)`);
  if (!num(s.x) || !num(s.z) || !num(s.r)) { fail(`site ${k}: x, z, r must be numbers`); continue; }
  if (s.r < 4 || s.r > 20) fail(`site ${k}: r ${s.r} - use 4..20`);
  if (k === "camp" && s.r < 10) fail("site camp: r must be 10+ (the camp needs room)");
  if (Math.abs(s.z) + s.r > 50) fail(`site ${k}: |z| + r = ${Math.abs(s.z) + s.r} > 50 - the place leaves the land (keep |z| + r <= 50)`);
  if (num(L.x0) && (s.x - s.r < L.x0 + 2 || s.x + s.r > L.x1 - 2)) fail(`site ${k}: x ${s.x} ± ${s.r} leaves the land ${L.x0}..${L.x1} (keep 2 blocks from the ends)`);
  if (s.base !== undefined && (!num(s.base) || s.base < -4 || s.base > 16)) fail(`site ${k}: base ${s.base} - use -4..16 (height over the grass)`);
  if (!str(s.what, 15)) fail(`site ${k}: "what" - say what stands here (buildings, things) in 1-2 sentences`);
}
for (let i = 0; i < sites.length; i++) for (let j = i + 1; j < sites.length; j++) {
  const [a, A] = sites[i], [b, B] = sites[j];
  if (!num(A.x) || !num(B.x)) continue;
  const d = Math.hypot(A.x - B.x, A.z - B.z);
  if (d < A.r + B.r) fail(`sites ${a} and ${b} overlap (centres ${d.toFixed(0)} apart, radii ${A.r} + ${B.r}) - move them apart`);
}
const water = Array.isArray(P.water) ? P.water : [];
for (const w of water) {
  if (!num(w.x) || !num(w.z) || !num(w.r)) { fail(`water ${w.id}: x, z, r must be numbers`); continue; }
  if (Math.abs(w.z) + w.r > 52) fail(`water ${w.id}: |z| + r > 52 - it leaves the land`);
  for (const [k, s] of sites) if (num(s.x) && Math.hypot(w.x - s.x, w.z - s.z) < w.r + s.r - 2 && w.kind !== "river") warn(`water ${w.id} covers part of site ${k} - is that meant (a pier, a shore)?`);
}
const siteOk = (id, where) => { if (!S[id]) { fail(`${where}: site "${id}" is not in sites`); return false; } return true; };

// ── NPCs ──
const N = P.npcs ?? {};
if (Object.keys(N).length < 2) fail(`${Object.keys(N).length} NPCs - a plan needs 2+ characters`);
for (const [k, n] of Object.entries(N)) {
  if (!ID.test(k)) fail(`npc id "${k}": lower-case latin, digits, _`);
  if (!str(n.name)) fail(`npc ${k}: name`);
  if (siteOk(n.site, `npc ${k}`) && (!num(n.dx) || !num(n.dz) || Math.hypot(n.dx, n.dz) > S[n.site].r)) fail(`npc ${k}: dx, dz must be numbers inside its site (r ${S[n.site].r})`);
  if (!str(n.character, 8)) fail(`npc ${k}: character - 5-10 words`);
  const mob = String(n.mob ?? "").replace(/^minecraft:/, "");
  if (!mob) fail(`npc ${k}: mob - who ${n.name ?? k} is in the game: a cat for a cat, a wolf for a dog, a villager_v2 for a peasant, "npc" only for a person no mob fits (${[...NPC_MOBS].join(", ")})`);
  else if (!NPC_MOBS.has(mob)) fail(`npc ${k}: mob "${mob}" - one of ${[...NPC_MOBS].join(", ")} (they stand still and never hit back)`);
  // under water only "npc" stays on the floor: a villager or an animal floats up (measured 2026-12-09)
  else if (S[n.site]?.underwater && mob !== "npc") fail(`npc ${k}: stands in the underwater site ${n.site} as a "${mob}" - it would float up to the surface; under water a character is mob "npc" (or put it on the shore or a pier)`);
  if (!str(n.greets, 10)) fail(`npc ${k}: greets - the first line they say`);
}
const names = new Set([...Object.values(N).map((n) => low(n.name)), ...Object.values(N).flatMap((n) => words(n.name).filter((w) => w.length >= 4)), low(W.title), ...words(W.title).filter((w) => w.length >= 4)]);

// ── fights (by the rules for children, 07) ──
const F = P.fights ?? {};
for (const [k, f] of Object.entries(F)) {
  if (!ID.test(k)) fail(`fight id "${k}": lower-case latin, digits, _`);
  siteOk(f.site, `fight ${k}`);
  if (!["step", "manual", "auto", "side"].includes(f.trigger)) fail(`fight ${k}: trigger "${f.trigger}" - step, manual, auto or side`);
  if (!str(f.goal, 8)) warn(`fight ${k}: no goal beyond "kill them all" (protect, hold, destroy totems, ...)`);
  const waves = Array.isArray(f.waves) ? f.waves : [];
  if (!waves.length && !f.boss) fail(`fight ${k}: no waves and no boss`);
  if (waves.length > 4) fail(`fight ${k}: ${waves.length} waves - at most 4 for children`);
  waves.forEach((w, i) => {
    if (!Array.isArray(w) || !w.length) { fail(`fight ${k} wave ${i + 1}: a list of {type, count}`); return; }
    const total = w.reduce((a, m) => a + (num(m.count) ? m.count : 1), 0);
    if (total > 6) fail(`fight ${k} wave ${i + 1}: ${total} monsters for one player - at most 6 (counts grow ×1.5 per extra player)`);
    for (const m of w) {
      const t = String(m.type ?? "").replace(/^minecraft:/, "");
      if (BAD_MOBS.test(t)) fail(`fight ${k}: "${t}" is too hard or frightening for children (07: ${[...MOBS].join(", ")})`);
      else if (!MOBS.has(t)) fail(`fight ${k}: mob "${t}" is not in the list for children (${[...MOBS].join(", ")}) - give a story name with "name" instead`);
    }
  });
  if (f.boss) {
    const t = String(f.boss.type ?? "").replace(/^minecraft:/, "");
    if (!MOBS.has(t)) fail(`fight ${k}: boss type "${t}" - use one of ${[...MOBS].join(", ")}`);
    if (!num(f.boss.hp) || f.boss.hp < 4 || f.boss.hp > 10) fail(`fight ${k}: boss hp ${f.boss.hp} - 4..10`);
    if (!str(f.boss.name)) fail(`fight ${k}: boss needs a name`);
  }
  if (f.arena) {
    if (!num(f.arena.r) || f.arena.r < 6 || f.arena.r > 16) fail(`fight ${k}: arena r ${f.arena.r} - 6..16`);
    if (S[f.site] && num(f.arena.r) && f.arena.r + 1 > S[f.site].r) fail(`fight ${k}: arena r ${f.arena.r} does not fit in site ${f.site} (r ${S[f.site].r}) - make the site bigger`);
  }
}
const fightRef = (id, where) => { if (id && !F[id]) fail(`${where}: fight "${id}" is not in fights`); };

// ── underwater stage (2026-12-06, user: one fully underwater stage where the story has water) ──
{ const uw = Object.entries(P.sites ?? {}).filter(([, v]) => v && v.underwater);
  if (uw.length > 1) fail(`sites: ${uw.length} underwater sites (${uw.map(([k]) => k).join(", ")}) - at most one place is under water`);
  if (uw.length && !/мор|озер|подвод|пучин|омут|водян|русал|садко|рыбк/i.test(SHEET_TEXT)) fail(`site ${uw[0][0]}: underwater, but the sheet has no sea/lake/underwater kingdom - keep it on land`);
  for (const [k, v] of uw) { if (k === "camp") fail("site camp: the camp is on land"); if (!(v.r >= 8 && v.r <= 12)) fail(`site ${k}: an underwater site has r 8-12 (now ${v.r})`); } }
// ── riddles ──
// a folk riddle from the bank (riddles.json next to this file) must have its folk answer (2026-12-06: "Висит груша" -> "Молния",
// "Не лает, не кусает" -> "Собака"); a riddle used in recent worlds (recent-riddles.json) is not used again
const norm = (t) => String(t ?? "").toLowerCase().replace(/ё/g, "е").replace(/[^а-яa-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const here = new URL(".", import.meta.url).pathname;
const BANK = (() => { try { return JSON.parse(readFileSync(here + "riddles.json", "utf8")); } catch { return []; } })();
const RECENT = (() => { try { return JSON.parse(readFileSync(here + "recent-riddles.json", "utf8")); } catch { return []; } })();
const RD = Array.isArray(P.riddles) ? P.riddles : [];
const allText = low(JSON.stringify({ steps: P.steps, npcs: P.npcs, twist: P.twist, finale: P.finale, side: P.side }));
const answers = new Set();
for (const r of RD) {
  const a = low(r.answer).trim();
  if (!str(r.question, 15)) fail(`riddle ${r.id}: question - write the riddle itself`);
  if (!a) { fail(`riddle ${r.id}: no answer`); continue; }
  if (answers.has(a)) fail(`riddle ${r.id}: answer "${r.answer}" is used twice in the world`); answers.add(a);
  const re = new RegExp(`(^|[^а-яa-z])${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
  if (re.test(low(r.question)) || (r.hint && re.test(low(r.hint)) && !/(найд|спрят|в другом|на обороте|за |под |у )/.test(low(r.hint)))) fail(`riddle ${r.id}: the answer "${r.answer}" is in the riddle's own text - players must guess it`);
  if (names.has(a) || [...names].some((n) => n.length >= 4 && (a === n || a.split(/\s+/).includes(n)))) fail(`riddle ${r.id}: the answer "${r.answer}" is a name from the story - everyone knows it (02 §6: a real folk riddle with an answer outside the story)`);
  const wr = Array.isArray(r.wrong) ? r.wrong.map(low).filter(Boolean) : [];
  if (wr.length < 2 || new Set(wr).size < wr.length || wr.includes(a)) fail(`riddle ${r.id}: needs 2+ different wrong answers (not the right one)`);
  const lens = [a, ...wr].map((x) => x.split(/\s+/).length);
  if (Math.max(...lens) - Math.min(...lens) > 2) warn(`riddle ${r.id}: answers of very different length (${[r.answer, ...(r.wrong ?? [])].join(" / ")}) - wrong ones should be of the same kind`);
  for (const w of wr) if (names.has(w)) warn(`riddle ${r.id}: wrong answer "${w}" is a name from the story - use things of the same kind as the answer`);
  { const q = norm(r.question), b = BANK.find((x) => q.includes(norm(x.key)));
    if (!b && BANK.length) fail(`riddle ${r.id}: "${r.question}" is not in docs/RIDDLES.md - take a folk riddle from that list (with its answer); the model's own riddles had wrong answers`);
    if (b) for (const w of wr) if (b.a.map(norm).includes(norm(w))) fail(`riddle ${r.id}: wrong answer "${w}" is a right answer of this riddle`);
    if (b && !b.a.map(norm).includes(a.replace(/ё/g, "е"))) fail(`riddle ${r.id}: this is the folk riddle "${b.q}" - its answer is "${b.a[0]}", not "${r.answer}". Use the real answer (and wrong ones of the same kind) or pick another riddle`);
    const rec = RECENT.find((x) => q.includes(norm(x)) || norm(x).includes(q.slice(0, 25)));
    if (rec) fail(`riddle ${r.id}: "${r.question}" was already used in recent worlds - choose another folk riddle (the answer outside the story, 02 §6)`); }
  if (!str(r.opens, 3)) fail(`riddle ${r.id}: "opens" - what the right answer opens (a door, a chest, a path)`);
  if (r.npc && !N[r.npc]) fail(`riddle ${r.id}: npc "${r.npc}" is not in npcs`);
}

// ── steps ──
// characters look like who they are, not all the same "npc" (2026-12-08 bremen: the donkey, the dog, the cat and the
// rooster were four identical people)
{ const ms = Object.values(N).map((n) => String(n.mob ?? "").replace(/^minecraft:/, ""));
  if (ms.length >= 2 && ms.every((m) => m === "npc")) warn(`all ${ms.length} characters are "npc" (the same person) - give the ones the story makes animals, villagers or golems their mob`); }

// variety of monsters: not the same zombies and skeletons in every world (07 "Variety")
{
  const all = Object.values(F).flatMap((f) => [...(Array.isArray(f.waves) ? f.waves.flat() : []), ...(f.boss ? [f.boss] : [])])
    .map((m) => String(m?.type ?? "").replace(/^minecraft:/, "")).filter(Boolean);
  const kinds = new Set(all), fresh = [...kinds].filter((t) => !USUAL.has(t));
  if (all.length && fresh.length < 2) fail(`fights use ${[...kinds].join(", ")} - zombies, skeletons, spiders and witches (and their husk, drowned, stray, cave_spider skins) were in every world; bring in at least 2 other kinds that suit the story (${[...MOBS].filter((t) => !USUAL.has(t)).join(", ")}), with story names (07 "Variety")`);
  else if (all.length && kinds.size < 4) warn(`fights use ${kinds.size} kinds of monsters (${[...kinds].join(", ")}) - 4 or more keep fights fresh (07 "Variety")`);
}

const ST = Array.isArray(P.steps) ? P.steps : [];
if (ST.length < 3) fail(`${ST.length} main steps - a one-region world needs 3+`);
const flags = new Set(), stepIds = new Set();
let two = 0;
const pt = (p, where) => { if (!p || !siteOk(p.site, where) || !num(p.dx) || !num(p.dz)) { fail(`${where}: needs {site, dx, dz} with numbers`); return null; }
  if (Math.hypot(p.dx, p.dz) > S[p.site].r + 25) warn(`${where}: ${Math.hypot(p.dx, p.dz).toFixed(0)} blocks from the centre of ${p.site} - far outside the place`);
  return [S[p.site].x + p.dx, S[p.site].z + p.dz]; };
for (const [i, s] of ST.entries()) {
  const w = `step ${s.id ?? i}`;
  if (!ID.test(s.id ?? "")) fail(`${w}: id - lower-case latin, digits, _`);
  if (stepIds.has(s.id)) fail(`${w}: id used twice`); stepIds.add(s.id);
  if (!MECH.has(s.mechanic)) fail(`${w}: mechanic "${s.mechanic}" is not in the catalog (M1..M36, 03-mechanics.md)`);
  if (!ID.test(s.flag ?? "")) fail(`${w}: flag - lower-case latin, digits, _`);
  if (flags.has(s.flag)) fail(`${w}: flag "${s.flag}" used twice`); flags.add(s.flag);
  siteOk(s.site, w);
  if (s.npc && !N[s.npc]) fail(`${w}: npc "${s.npc}" is not in npcs`);
  if (!str(s.short) || s.short.trim().split(/\s+/).length > 8) fail(`${w}: short - the goal in up to 8 words`);
  for (const f of ["story", "players", "coop", "solo", "feedback"]) if (!str(s[f], 10)) fail(`${w}: "${f}" - write it (a sentence)`);
  if (s.needsTwo) { two++; if (!/(один|одн|соло|если игрок|single|alone|одного|solo|one player|by (him|her|them)sel)/i.test(s.solo ?? "")) warn(`${w}: needsTwo, but "solo" does not say what one player does`); }
  if (/^(иди|дойди|поговори|сходи|walk|talk)/i.test(low(s.players))) warn(`${w}: "players" starts with walking/talking - a main step needs a verb (02 §6: talk/walk alone scores 0)`);
  const d = s.details ?? {};
  switch (s.mechanic) {
    case "M2": {
      const ps = (d.points ?? []).map((p, j) => pt(p, `${w} details.points[${j}]`));
      if (ps.length < 2) { fail(`${w} (M2): details.points needs 2 places`); break; }
      if (ps[0] && ps[1]) { const dd = Math.hypot(ps[0][0] - ps[1][0], ps[0][1] - ps[1][1]);
        if (dd < 6) fail(`${w} (M2): the two keys are ${dd.toFixed(0)} blocks apart - 6+ so one player cannot hold both`);
        if (!num(d.windowSec) || d.windowSec < 1.5 * dd / 4.3) fail(`${w} (M2): windowSec ${d.windowSec} - at least 1.5 × walking time between the keys (${(1.5 * dd / 4.3).toFixed(1)} s)`); }
      if (!s.needsTwo) warn(`${w} (M2): two keys at once - set needsTwo: true`);
      break; }
    case "M6": if (!RD.some((r) => r.id === d.riddle)) fail(`${w} (M6): details.riddle "${d.riddle}" is not in riddles`); break;
    case "M7": {
      const fs = d.finds ?? [];
      if ((d.n ?? fs.length) < 3 || fs.length < (d.n ?? 3)) fail(`${w} (M7): ${fs.length} finds - 3+ with {site, dx, dz, where, text}`);
      fs.forEach((f, j) => { pt(f, `${w} find ${j}`); if (!str(f.where, 4)) fail(`${w} find ${j}: "where" - behind what it is hidden`); if (!str(f.text, 4)) warn(`${w} find ${j}: no "text" (a line when it is found)`); });
      const xz = fs.map((f, j) => pt(f, `${w} find ${j}`)).filter(Boolean);
      if (xz.length >= 2 && xz.every((p) => Math.abs(p[1]) <= 4)) warn(`${w} (M7): all finds lie on the road (z ≈ 0) - hide them off the road`);
      fightRef(d.guard, `${w} (M7) guard`);
      break; }
    case "M8": {
      const line = pt(d.line, `${w} details.line`);
      const tg = d.targets ?? [];
      if ((d.n ?? tg.length) < 3 || tg.length < 3) fail(`${w} (M8): ${tg.length} targets - 3+ as {dx, dz, dy} from the line`);
      for (const [j, t] of tg.entries()) {
        if (!num(t.dx) || !num(t.dz)) { fail(`${w} target ${j}: dx, dz numbers (from the shooting line)`); continue; }
        const dd = Math.hypot(t.dx, t.dz);
        if (dd < 8) fail(`${w} target ${j}: ${dd.toFixed(1)} blocks from the line - 8+ (the bench counts hits from 8+ blocks)`);
        if (dd > 24) warn(`${w} target ${j}: ${dd.toFixed(0)} blocks - far for a child (12-18 is good)`);
        if (!str(t.on, 3) && !num(t.dy)) warn(`${w} target ${j}: say what keeps it out of reach ("on": over water / on a post) or a height dy`);
      }
      if (line && !/(bow|лук)/i.test(JSON.stringify(P.kit ?? []) + JSON.stringify(Object.entries(P.rewards ?? {}).filter(([k]) => ST.findIndex((x) => x.id === k) < i))))
        fail(`${w} (M8): nobody has a bow before this step - put a bow (+ arrows) in kit or in the reward of an EARLIER step`);
      break; }
    case "M3": if (!d.zone || !num(d.seconds)) fail(`${w} (M3): details.zone {site, r} and seconds`); fightRef(d.fight, `${w} (M3)`); break;
    case "M4": if (!F[d.fight]) fail(`${w} (M4): details.fight "${d.fight}" is not in fights`); break;
    case "M5": if (!num(d.levers) || !d.clueSite || d.clueSite === s.site) fail(`${w} (M5): details.levers and a clueSite that is NOT the step's own site (an answer next to the puzzle is no puzzle)`); else siteOk(d.clueSite, `${w} clueSite`); break;
    case "M17": if (!num(d.notes) || d.notes < 8 || d.notes > 10) fail(`${w} (M17): details.notes 8-10 (a melody of 4-6 notes is too easy; 4-5 note buttons, each note repeats up to 3 times)`); break;
    case "M18": if (!Array.isArray(d.options) || d.options.length < 2 || d.options.some((o) => !str(o.consequence, 5))) fail(`${w} (M18): 2+ options, each with its own consequence`); break;
    case "M19": if (!d.change && !(P.finale?.step === s.id)) fail(`${w} (M19): details.change {flag, site, blocks, what}`); break;
  }
}
if (two < 2) fail(`${two} step(s) with needsTwo - at least 2 main steps must need two players by their mechanic (each with a solo way)`);
const famUsed = new Set(ST.map((s) => FAMILY[s.mechanic]).filter(Boolean));
if (famUsed.size < 3) warn(`main steps use ${famUsed.size} mechanic families (${[...famUsed].join(", ")}) - more variety plays better`);
const mechs = ST.map((s) => s.mechanic);
const dup = mechs.filter((m, i) => mechs.indexOf(m) !== i && m !== "M4");
if (dup.length) warn(`mechanics repeat: ${[...new Set(dup)].join(", ")} - a repeat needs a clear twist`);
const fightStep = ST.findIndex((s) => s.mechanic === "M4" || s.mechanic === "M3");
if (fightStep >= 0 && fightStep > 0 && ["M4", "M3"].includes(ST[fightStep - 1].mechanic)) warn("two fights back to back - put something calm between them");

// ── twist, side, finale, coverage ──
const T = P.twist;
if (!T) fail("no twist");
else {
  if (!stepIds.has(T.afterStep)) fail(`twist.afterStep "${T.afterStep}" is not a step id`);
  if (!ID.test(T.flag ?? "")) fail("twist.flag - lower-case latin");
  siteOk(T.site, "twist");
  for (const f of ["what", "change", "why"]) if (!str(T[f], 10)) fail(`twist.${f}: write it (a sentence)`);
  if (flags.has(T.flag)) fail(`twist.flag "${T.flag}" is also a step flag - the twist needs its own flag (a barrier changes the world when it is set)`);
}
const SD = Array.isArray(P.side) ? P.side : P.side ? [P.side] : [];
if (!SD.length) fail("no side quest");
for (const q of SD) {
  // the engine's side quests are collect, kill, fight (and flag, which needs step code no stage writes for a side quest):
  // "talk" was allowed here but the engine has none - 2026-12-08 wordless koschei: the story stage made it a "flag" side quest
  // with a made-up flag and its gate failed "nothing calls setFlag"
  if (q.type === "talk") fail(`side ${q.id}: type "talk" does not exist in the engine - make it "collect" (its finds are what the players bring or find; n = the number of finds) or "fight"`);
  else if (!["collect", "kill", "fight"].includes(q.type)) fail(`side ${q.id}: type collect, kill or fight`);
  if (q.type === "fight" && !F[q.fight]) fail(`side ${q.id}: type fight needs "fight": the id of a fight in fights (trigger "side")`);
  if (q.type === "collect") {
    const fs = q.finds ?? [];
    if ((q.n ?? 0) < 1 || fs.length < q.n) fail(`side ${q.id}: n ${q.n} but ${fs.length} finds`);
    fs.forEach((f, j) => pt(f, `side ${q.id} find ${j}`));
  }
  if (q.guard && !F[q.guard] && !RD.some((r) => r.id === q.guard)) fail(`side ${q.id}: guard "${q.guard}" is neither a fight nor a riddle`);
}
const FN = P.finale;
if (!FN) fail("no finale");
else {
  if (!stepIds.has(FN.step)) fail(`finale.step "${FN.step}" is not a step id`);
  const c = FN.change ?? {};
  if (!ID.test(c.flag ?? "") || !siteOk(c.site, "finale.change") || !num(c.blocks) || !str(c.what, 10)) fail("finale.change: {flag, site, blocks, what} - the visible change of the world at the end");
  if (!str(FN.victory, 10)) fail("finale.victory - the victory text");
}
const flagIds = [...flags, T?.flag, FN?.change?.flag].filter(Boolean);
const dupF = flagIds.filter((f, i) => flagIds.indexOf(f) !== i);
if (dupF.length > 1 || (dupF.length === 1 && dupF[0] !== FN?.change?.flag)) warn(`flags used twice: ${[...new Set(dupF)].join(", ")}`);

// sheet items: every numbered item and Twist/Side/Payoff is in coverage, pointing at a step (with the sheet's mechanic) or twist/side/finale
const C = P.coverage ?? {};
if (sheetPath && existsSync(sheetPath)) {
  const sheet = readFileSync(sheetPath, "utf8");
  const body = sheet.includes("СЦЕНАРНЫЙ ЛИСТ:") ? sheet.split("СЦЕНАРНЫЙ ЛИСТ:")[1] : sheet;
  const items = [...body.matchAll(/^\s*(\d+)\.\s.*?\b(M\d+)\b/gm)].map((m) => ({ k: m[1], mech: m[2] }));
  for (const it of items) {
    const target = C[it.k];
    const st = ST.find((s) => s.id === target) ?? ST.find((s) => String(s.sheet) === it.k);
    if (!st) { fail(`sheet item ${it.k} (${it.mech}) is not in the plan (coverage["${it.k}"] must name its step)`); continue; }
    if (st.mechanic !== it.mech) fail(`sheet item ${it.k} asks for ${it.mech}, the plan's step ${st.id} has ${st.mechanic} - keep the sheet's mechanic`);
  }
  const order = items.map((it) => ST.findIndex((s) => s.id === C[it.k] || String(s.sheet) === it.k)).filter((x) => x >= 0);
  if (order.some((x, i) => i && x < order[i - 1])) fail("the plan's steps are not in the sheet's order");
  for (const k of ["Twist", "Side", "Payoff"]) if (new RegExp(`^\\s*${k}:`, "m").test(body) && !C[k]) fail(`sheet item ${k} is not in coverage`);
  ok(`sheet: ${items.length} numbered items checked against the plan`);
}

// ── variety and story richness (warnings only) ──
const builds = new Set(sites.map(([, s]) => s.build).filter(Boolean));
if (builds.size < 2) warn("all places are built the same way - try a prefab, a cottage, a tent or a hand-built place (API.md)");
const textLen = ST.reduce((a, s) => a + String(s.story ?? "").length, 0);
if (textLen < 300) warn(`the steps' story texts are short (${textLen} characters) - say why each step matters`);
if (!str(W.tone, 10)) warn("world.tone: say how the characters talk (one voice for all texts)");

console.log(fails ? `PLANLINT FAIL: ${fails} problem(s), ${warns} warning(s)` : `PLANLINT PASS (${warns} warning(s))`);
process.exit(fails ? 1 : 0);
