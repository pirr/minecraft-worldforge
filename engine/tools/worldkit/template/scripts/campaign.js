// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// The campaign: story progress, side quests, gates and barriers, camps and respawns, gear upkeep,
// the on-screen guidance (locator marks, sidebar, action bar), the victory and the reset.
// Content comes from story.js; mechanics.js talks to this file through flags:
//   setFlag(id), hasFlag(id), setFlagProgress(id, "2/4"), mem(), step(), state(), choiceOf("1.2")
import { world, system, GameMode, LocationWaypoint, WaypointTexture, DisplaySlotId, ObjectiveSortOrder, EquipmentSlot } from "@minecraft/server";
import * as geo from "./geo.js";
import * as T from "./story.js";
import { BARRIERS, MARKERS, setBarrier, setMarker, openBarrierAnimated, restoreDynamic, withWholeWorld, isBuilt } from "./gen.js";
import { stopFight, resetAllFights, markDone, tickFights, onFightDone, bossBarFor, isActive, aliveCount, nearestEnemy } from "./combat.js";
import { log, sleep, ow, rand, dist2, title, sound, soundAll, tellAll, everyone, makeItem, giveItem, inventory, countNamed, getP, setP, mcId } from "./util.js";

const { CHAPTERS, NPCS, CAMPS, FIGHTS } = T;
const SIDE = T.SIDE ?? [];
const KIT = T.KIT ?? { armor: [], items: [] };
const REWARDS = T.REWARDS ?? {};
const TALK = T.TALK ?? {};
const WORLD = T.WORLD ?? {};
export const JOURNAL = { id: "compass", name: "§6Дневник", lore: ["§7Используй, чтобы открыть:", "§7задания, отряд, карту земель."], keep: true, lock: true, ...(T.JOURNAL ?? {}) };
export const worldTitle = () => WORLD.title ?? "§6§lПриключение";

// ── State ───────────────────────────────────────────────────────────────────
const KEY = "tpl:state";
const fresh = () => ({
  run: Math.random().toString(36).slice(2, 8),
  ch: 0, st: 0, unlocked: 0, started: false, done: false, t0: 0, t1: 0,
  got: {}, side: {}, fights: {}, flags: {}, choices: {},
});
let S = fresh();
export const state = () => S;
function load() {
  try {
    const raw = world.getDynamicProperty(KEY);
    if (typeof raw === "string") S = { ...fresh(), ...JSON.parse(raw) };
    else save();
  } catch (e) {
    log(`state load failed, starting fresh: ${e}`);
    S = fresh();
    save();
  }
}
function save() {
  world.setDynamicProperty(KEY, JSON.stringify(S));
  hudDirty = true;
}

export const chapter = () => CHAPTERS[S.ch];
export const step = () => (S.done ? undefined : CHAPTERS[S.ch]?.steps[S.st]);
export const stepKey = () => `${S.ch}.${S.st}`;
/** The choice made at a talk step with choices: choiceOf("1.2") -> index of the chosen button. */
export const choiceOf = (key) => S.choices[key];
const ground = (x, z) => geo.ground(x, z);
const overworld = (p) => p.dimension.id === "minecraft:overworld";
const passed = ([ch, st]) => S.done || S.ch > ch || (S.ch === ch && S.st > st);
const STEP_AT = {}; // "ch.st" -> [ch, st]
CHAPTERS.forEach((c, ci) => c.steps.forEach((s, si) => (STEP_AT[`${ci}.${si}`] = [ci, si])));

// ── Memory for mechanics: empties itself after a reset ──────────────────────
const MEM = {};
let memRun;
/** Memory for mechanics.js (hits so far, notes played...). It empties itself after a campaign reset. */
export function mem() {
  if (memRun !== S.run) {
    memRun = S.run;
    for (const k of Object.keys(MEM)) delete MEM[k];
  }
  return MEM;
}

// ── Gear ────────────────────────────────────────────────────────────────────
const TIER = { leather: 1, golden: 2, chainmail: 3, iron: 4, diamond: 5, netherite: 6 };
const tierOf = (id) => TIER[(id ?? "").replace("minecraft:", "").split("_")[0]] ?? 0;
const specOf = (id) => (typeof id === "string" ? { id } : id);
function equipBetter(player, slot, spec) {
  try {
    const eq = player.getComponent("minecraft:equippable");
    const cur = eq.getEquipment(EquipmentSlot[slot]);
    if (cur && tierOf(cur.typeId) >= tierOf(spec.id) && !spec.force) return giveItem(player, spec);
    eq.setEquipment(EquipmentSlot[slot], makeItem(spec, 1));
  } catch {
    giveItem(player, spec);
  }
}
function giveReward(player, r) {
  if (!r) return;
  for (const [slot, id] of r.armor ?? []) equipBetter(player, slot, specOf(id));
  for (const it of r.items ?? []) giveItem(player, it);
}
function giveJournal(player) {
  if (countNamed(player, JOURNAL.name) === 0) giveItem(player, JOURNAL);
}
/** Reward keys of the steps already done. */
function passedRewards() {
  const out = [];
  CHAPTERS.forEach((c, ci) => c.steps.forEach((s, si) => s.reward && passed([ci, si]) && out.push(s.reward)));
  return out;
}
/** Everything a player who joins late should already have: the kit and every reward so far. */
function catchUp(player) {
  for (const [slot, spec] of KIT.armor ?? []) equipBetter(player, slot, specOf(spec));
  for (const it of KIT.items ?? []) giveItem(player, it);
  for (const k of passedRewards()) giveReward(player, REWARDS[k]);
}
function clearPlayer(player) {
  try {
    inventory(player)?.clearAll();
    const eq = player.getComponent("minecraft:equippable");
    for (const s of ["Head", "Chest", "Legs", "Feet", "Offhand"]) eq?.setEquipment(EquipmentSlot[s], undefined);
  } catch {}
  for (const e of player.getEffects()) {
    try {
      player.removeEffect(e.typeId);
    } catch {}
  }
}

// Adventure mode leaves no way to craft or repair, so gear must not break: worn items are mended
// well before they would, and at a camp a player without a weapon gets one back.
function mend(it) {
  const d = it?.getComponent("minecraft:durability");
  if (!d || d.damage < d.maxDurability * 0.6) return false;
  d.damage = 0;
  return true;
}
function mendGear(player) {
  try {
    const inv = inventory(player);
    for (let i = 0; i < (inv?.size ?? 0); i++) {
      const it = inv.getItem(i);
      if (mend(it)) inv.setItem(i, it);
    }
    const eq = player.getComponent("minecraft:equippable");
    for (const s of ["Head", "Chest", "Legs", "Feet", "Offhand"]) {
      const it = eq?.getEquipment(EquipmentSlot[s]);
      if (mend(it)) eq.setEquipment(EquipmentSlot[s], it);
    }
  } catch (e) {
    log(`mend ${player.name}: ${e}`);
  }
}
const isWeapon = (id) => /_sword$|_axe$|trident$|mace$/.test(id ?? "");
function restockWeapons(player) {
  const inv = inventory(player);
  if (!inv) return;
  const ids = [];
  for (let i = 0; i < inv.size; i++) ids.push(inv.getItem(i)?.typeId ?? "");
  const given = [];
  // the best weapon the party has earned so far: the last one in the kit and the rewards
  const earned = [...(KIT.items ?? []), ...passedRewards().flatMap((k) => REWARDS[k]?.items ?? [])].filter((it) => isWeapon(mcId(it.id)));
  if (earned.length && !ids.some(isWeapon)) {
    const w = earned[earned.length - 1];
    giveItem(player, { ...w, n: 1 });
    given.push(w.name ?? w.id);
  }
  const bow = (KIT.items ?? []).find((it) => mcId(it.id) === "minecraft:bow");
  if (bow && !ids.includes("minecraft:bow")) {
    giveItem(player, bow);
    given.push(bow.name ?? "лук");
  }
  if (bow && !ids.includes("minecraft:arrow")) giveItem(player, { id: "arrow", n: 1 });
  if (given.length) player.sendMessage(`§7У костра вам выдали: ${given.join("§7, ")}`);
}

// ── Joining ─────────────────────────────────────────────────────────────────
const firstGoal = () => CHAPTERS[0]?.steps[0]?.short ?? "";
export function onJoin(player) {
  try {
    player.camera.clear();
  } catch {}
  if (!isBuilt()) {
    player.sendMessage("§eМир ещё строится. Подождите пару минут...");
    return;
  }
  const p = getP(player);
  if (p.run !== S.run) {
    clearPlayer(player);
    p.run = S.run;
    p.camp = S.unlocked;
    setP(player, p);
    catchUp(player);
    const camp = CAMPS[S.unlocked];
    player.teleport(camp.pos, { dimension: ow() });
    player.setSpawnPoint({ dimension: ow(), ...camp.pos });
    for (const line of WORLD.intro ?? []) player.sendMessage(line);
    title(player, worldTitle(), S.started ? `§7Отряд уже в пути: ${geo.landName(S.unlocked)}` : `§7${firstGoal()}`, 100);
  }
  giveJournal(player);
  if (player.getGameMode() === GameMode.Survival) player.setGameMode(GameMode.Adventure);
  hudDirty = true;
}

// ── Story progress ──────────────────────────────────────────────────────────
function openGate(i) {
  S.unlocked = Math.max(S.unlocked, i + 1);
  save();
  for (const p of everyone()) {
    title(p, "§aПуть открыт!", `§7Дальше: §f${geo.landName(i + 1)}`, 80);
    sound(p, "random.door_open", 0.6);
  }
  barrierTick();
}

function finishStep() {
  const s = step();
  if (!s) return;
  if (!S.started) {
    S.started = true;
    S.t0 = Date.now();
  }
  if (s.after) tellAll(s.after);
  if (s.reward) {
    for (const p of everyone()) giveReward(p, REWARDS[s.reward]);
    tellAll("§6[Награда]§7 Каждый в отряде получил награду!");
  }
  if (s.gate !== undefined) openGate(s.gate);
  S.st++;
  if (S.st >= CHAPTERS[S.ch].steps.length) {
    if (S.ch + 1 < CHAPTERS.length) {
      S.ch++;
      S.st = 0;
    } else {
      S.st = CHAPTERS[S.ch].steps.length - 1;
      save();
      victory();
      return;
    }
  }
  save();
  const n = step();
  if (n) {
    for (const p of everyone()) {
      p.sendMessage(`§e[Задание]§f ${n.text}`);
      sound(p, "random.orb", 1.2);
    }
  }
  barrierTick();
}

/** An NPC button for the current talk step; choice = the button index for steps with choices. */
export function completeTalk(player, npc, choice = 0) {
  const s = step();
  if (!s || s.type !== "talk" || s.npc !== npc) return false;
  if (s.choices) {
    const c = s.choices[choice];
    if (!c) return false;
    if (c.wrong) {
      player?.sendMessage(c.wrong);
      if (player) sound(player, "note.bass", 0.6);
      return false;
    }
    S.choices[stepKey()] = choice;
    if (c.flag) S.flags[c.flag] = true;
    if (c.after) tellAll(c.after);
  }
  finishStep();
  return true;
}

onFightDone((id) => {
  S.fights[id] = true;
  markDone(id);
  const f = FIGHTS[id];
  if (f?.after) tellAll(f.after);
  const s = step();
  if (s?.type === "fight" && s.fight === id) finishStep();
  for (const q of SIDE) if (q.type === "fight" && q.fight === id) completeSide(q.id);
  save();
});

// ── Side quests ─────────────────────────────────────────────────────────────
export const sideOf = (id) => S.side[id] ?? { s: "new", n: 0 };
export const sideDef = (id) => SIDE.find((q) => q.id === id);
export function sideProgress(q) {
  if (q.type === "collect") return MARKERS.filter((m) => m.set === q.set && S.got[m.id]).length;
  if (q.type === "kill") return sideOf(q.id).n ?? 0;
  return sideOf(q.id).s === "done" ? 1 : 0;
}
export const sideTotal = (q) => (q.type === "collect" || q.type === "kill" ? q.n ?? 1 : 1);
export function acceptSide(id) {
  const q = sideDef(id);
  if (!q || sideOf(id).s !== "new") return;
  S.side[id] = { s: "active", n: 0 };
  save();
  tellAll(`§b[Новое задание]§f ${q.title}: §7${q.text}`);
  soundAll("random.orb", 1.5);
  if ((q.type === "collect" && sideProgress(q) >= q.n) || (q.type === "flag" && S.flags[q.flag])) completeSide(id);
}
function completeSide(id) {
  const q = sideDef(id);
  if (!q || sideOf(id).s === "done") return;
  S.side[id] = { ...sideOf(id), s: "done" };
  save();
  for (const p of everyone()) {
    for (const it of q.reward ?? []) giveItem(p, it);
    sound(p, "random.levelup");
  }
  if (q.after) tellAll(q.after);
  tellAll(`§a[Задание выполнено]§f ${q.title}§7 — награда у каждого в отряде.`);
}
export function onKill(typeId, loc) {
  const zone = geo.zoneAt(loc.x);
  for (const q of SIDE) {
    if (q.type !== "kill" || (q.land !== undefined && q.land !== zone) || !q.mobs.map(mcId).includes(typeId)) continue;
    const st = sideOf(q.id);
    if (st.s !== "active") continue;
    st.n = (st.n ?? 0) + 1;
    S.side[q.id] = st;
    save();
    if (st.n >= q.n) completeSide(q.id);
    else tellAll(`§b${q.title}: ${st.n}/${q.n}`);
  }
}
export function activeSides() {
  return SIDE.filter((q) => q.land <= S.unlocked && sideOf(q.id).s === "active");
}

// ── Flags: "something happened", set by mechanics.js ────────────────────────
// A step { type: "flag", flag, at: [x, z] } completes when its flag is set (also if it was set
// earlier); a barrier with openFlag opens; a side quest { type: "flag", flag } completes.
export const hasFlag = (id) => !!S.flags[id];
export function setFlag(id) {
  if (S.flags[id]) return;
  S.flags[id] = true;
  save();
  log(`flag ${id}`);
  for (const q of SIDE) if (q.type === "flag" && q.flag === id) completeSide(q.id);
  const s = step();
  if (s?.type === "flag" && s.flag === id) finishStep();
  else barrierTick();
}
// A counter a mechanic shows next to its step: setFlagProgress("bells", "2/3"). It appears on the
// sidebar and in the action bar, which are rewritten every second, so a mechanic must never write
// the action bar itself.
const flagProgress = {};
/** The progress text a step module set for a flag (setFlagProgress), for the debug status line. */
export const flagProgressOf = (id) => flagProgress[id];
export function setFlagProgress(id, text) {
  flagProgress[id] = text;
  hudDirty = true;
}

// ── Barriers follow the story ───────────────────────────────────────────────
// Blocks only change in ticking chunks (near a player). A barrier opened far away therefore opens
// for real when someone comes close; each one is (re)written once it can be, and again whenever the
// state it should have changes.
const applied = new Map(); // barrier id -> closed state last written to the world
const ARENA_FIGHT = Object.fromEntries(Object.entries(FIGHTS).filter(([, f]) => f.arena).map(([id, f]) => [f.arena.barrier, id]));
const STEP_BARRIER = {};
CHAPTERS.forEach((c, ci) => c.steps.forEach((s, si) => s.barrier && (STEP_BARRIER[s.barrier] = [ci, si])));
function wantClosed(id) {
  const b = BARRIERS[id];
  if (b.openFlag) return !S.flags[b.openFlag];
  if (b.gate !== undefined) return b.gate >= S.unlocked;
  if (ARENA_FIGHT[id]) return isActive(ARENA_FIGHT[id]);
  if (STEP_BARRIER[id]) return !passed(STEP_BARRIER[id]);
  return b.closed;
}
const animated = (id) => BARRIERS[id].gate !== undefined || !!BARRIERS[id].openFlag || !!STEP_BARRIER[id];
function openNow(id) {
  applied.set(id, false);
  return openBarrierAnimated(id).then((ok) => {
    if (!ok && applied.get(id) === false) applied.delete(id); // try again when someone is near
    return ok;
  });
}
function barrierTick() {
  for (const id in BARRIERS) {
    const want = wantClosed(id);
    if (applied.get(id) === want) continue;
    try {
      if (!ow().isChunkLoaded(BARRIERS[id].boxes[0][0])) continue;
    } catch {
      continue;
    }
    if (!want && animated(id)) openNow(id);
    else if (setBarrier(id, want)) applied.set(id, want);
  }
}

// ── Markers (collect side quests) ───────────────────────────────────────────
function markerTick(p) {
  for (const m of MARKERS) {
    if (S.got[m.id]) continue;
    const dx = p.location.x - (m.x + 0.5);
    const dz = p.location.z - (m.z + 0.5);
    if (Math.abs(dx) > 8 || Math.abs(dz) > 8) continue;
    try {
      if (system.currentTick % 40 < 20) ow().spawnParticle("minecraft:villager_happy", { x: m.x + 0.5, y: m.y + 1.2, z: m.z + 0.5 });
    } catch {}
    if (Math.hypot(dx, dz) > 2 || Math.abs(p.location.y - m.y) > 2.5) continue;
    S.got[m.id] = true;
    try {
      setMarker(m, false);
    } catch {}
    const q = SIDE.find((s) => s.type === "collect" && s.set === m.set);
    save();
    sound(p, "random.pop");
    if (!q) continue;
    if (sideOf(q.id).s === "new") acceptSide(q.id);
    const n = sideProgress(q);
    tellAll(`§b${p.name} находит: ${q.item ?? "находку"} §f(${n}/${q.n})`);
    if (q.found?.[n - 1]) tellAll(q.found[n - 1]);
    if (n >= q.n) completeSide(q.id);
  }
}

// ── NPCs stay in place ──────────────────────────────────────────────────────
function ensureNpcs() {
  const d = ow();
  for (const [id, n] of Object.entries(NPCS)) {
    try {
      if (!d.isChunkLoaded(n.pos)) continue;
      // n.type: who the character is (a cat, a wolf, a villager...; default the plain "npc" person). A mob gets no damage,
      // no hitting back and no walking off (resistance/weakness/slowness 255); a hit knocks it ~7 blocks - homeNpc() and
      // this loop put it back. Players talk to a mob by hitting or using it (main.js); only "npc" has the dialogue button.
      const type = mcId(n.type ?? "npc");
      let found = d.getEntities({ tags: [`tpl_npc_${id}`] });
      for (const old of found.filter((e) => e.typeId !== type)) old.remove(); // the plan changed who it is
      found = found.filter((e) => e.typeId === type && e.isValid);
      if (found.length === 0) {
        const e = d.spawnEntity(type, n.pos, { initialPersistence: true, initialRotation: n.yaw ?? 0 });
        e.nameTag = n.name;
        e.addTag("tpl_npc");
        e.addTag(`tpl_npc_${id}`);
        if (type === "minecraft:npc")
          system.runTimeout(() => {
            try {
              e.runCommand("dialogue change @s tpl_npc");
              e.addTag("tpl_scene");
            } catch {}
          }, 5);
        else {
          for (const ef of ["resistance", "weakness", "slowness"]) e.addEffect(ef, 20000000, { amplifier: 255, showParticles: false });
          e.addTag("tpl_scene");
        }
        continue;
      }
      for (const extra of found.slice(1)) extra.remove();
      const e = found[0];
      const p = e.location;
      if (Math.abs(p.x - n.pos.x) > 0.6 || Math.abs(p.z - n.pos.z) > 0.6 || Math.abs(p.y - n.pos.y) > 1) e.teleport(n.pos, { rotation: { x: 0, y: n.yaw ?? 0 } });
      if (e.nameTag !== n.name) e.nameTag = n.name;
      if (!e.hasTag("tpl_scene")) {
        e.runCommand("dialogue change @s tpl_npc");
        e.addTag("tpl_scene");
      }
    } catch {}
  }
}

/** Put an NPC back on its spot at once (a hit knocks a mob character away). */
export function homeNpc(id) {
  const n = NPCS[id];
  if (!n) return;
  for (const e of ow().getEntities({ tags: [`tpl_npc_${id}`] })) try { e.teleport(n.pos, { rotation: { x: 0, y: n.yaw ?? 0 } }); } catch {}
}

// ── Where things are (locator marks and the HUD) ────────────────────────────
const xz = (a) => (a ? { x: a[0] + 0.5, y: ground(a[0], a[1]), z: a[1] + 0.5 } : undefined);
export function mainTarget(from) {
  const s = step();
  if (!s) return undefined;
  switch (s.type) {
    case "talk":
      return NPCS[s.npc]?.pos;
    case "reach":
      return CAMPS[s.camp]?.pos;
    case "fight": {
      const f = FIGHTS[s.fight];
      if (isActive(s.fight) && !f.boss) {
        const e = nearestEnemy(s.fight, from);
        if (e) return e;
      }
      return xz(f.arena && !isActive(s.fight) ? f.arena.entry : f.center);
    }
    case "flag":
      return xz(s.at);
  }
  return undefined;
}
function sideTargetOf(q, from) {
  switch (q.type) {
    case "collect": {
      let best;
      for (const m of MARKERS) if (m.set === q.set && !S.got[m.id] && (!best || dist2(from, m) < dist2(from, best))) best = m;
      return best && { x: best.x + 0.5, y: best.y, z: best.z + 0.5 };
    }
    case "fight":
      return xz(q.at ?? FIGHTS[q.fight]?.center);
    default:
      return xz(q.at);
  }
}
function sideTarget(from) {
  let best;
  for (const q of activeSides()) {
    const t = sideTargetOf(q, from);
    if (t && (!best || dist2(from, t) < dist2(from, best))) best = t;
  }
  return best;
}
export function stepProgress() {
  const s = step();
  if (s?.type === "flag" && flagProgress[s.flag]) return ` §b${flagProgress[s.flag]}`;
  if (s?.type === "fight" && isActive(s.fight) && !FIGHTS[s.fight].boss) {
    const n = aliveCount(s.fight);
    if (n) return ` §c(врагов: ${n})`;
  }
  return "";
}

// ── HUD: locator marks, sidebar, action bar ─────────────────────────────────
const wps = new Map(); // player id -> { main, side }
let waypointsOk = true;
const selector = (tex) => ({ textureBoundsList: [{ lowerBound: 0, texture: tex }] });
function waypointTick(p, main, side) {
  if (!waypointsOk) return;
  try {
    let w = wps.get(p.id);
    if (!w || !w.main.isValid) {
      w = {
        main: new LocationWaypoint({ dimension: ow(), ...(main ?? p.location) }, selector(WaypointTexture.Circle), { red: 1, green: 0.8, blue: 0.1 }),
        side: new LocationWaypoint({ dimension: ow(), ...(side ?? p.location) }, selector(WaypointTexture.SmallStar), { red: 0.3, green: 0.85, blue: 1 }),
      };
      wps.set(p.id, w);
    }
    for (const k of ["main", "side"]) if (!p.locatorBar.hasWaypoint(w[k])) p.locatorBar.addWaypoint(w[k]);
    for (const [k, t] of [["main", main], ["side", side]]) {
      w[k].isEnabled = !!t;
      if (t) w[k].setDimensionLocation({ dimension: ow(), x: t.x, y: t.y ?? p.location.y, z: t.z });
    }
  } catch (e) {
    waypointsOk = false;
    log(`waypoints disabled: ${e}`);
  }
}

let hudDirty = true;
let lastSidebar = "";
const minutes = (a, b) => Math.round((b - a) / 60000);
function sidebarTick() {
  const lines = [];
  if (!S.started) lines.push("§6Пролог", `§e» ${firstGoal()}`);
  else if (S.done) lines.push("§a§lПриключение пройдено!", `§7Время: ${minutes(S.t0, S.t1)} мин`);
  else {
    const s = step();
    lines.push(`§6${chapter().title}`);
    if (s) lines.push(`§e» ${s.short}${stepProgress()}`);
    for (const q of activeSides().slice(0, 3)) lines.push(`§b+ ${q.title} ${sideProgress(q)}/${sideTotal(q)}`);
    lines.push(`§7В пути: ${Math.floor((Date.now() - S.t0) / 60000)} мин`);
  }
  const key = lines.join("|");
  if (key === lastSidebar) return;
  lastSidebar = key;
  try {
    const sb = world.scoreboard;
    if (sb.getObjective("tpl_hud")) sb.removeObjective("tpl_hud");
    const obj = sb.addObjective("tpl_hud", worldTitle());
    lines.forEach((l, i) => obj.setScore(l, lines.length - i));
    sb.setObjectiveAtDisplaySlot(DisplaySlotId.Sidebar, { objective: obj, sortOrder: ObjectiveSortOrder.Descending });
  } catch (e) {
    log(`sidebar: ${e}`);
  }
}
function actionBarTick(p, main) {
  const boss = bossBarFor(p);
  if (boss) return p.onScreenDisplay.setActionBar(boss);
  const s = step();
  let txt = "";
  if (!S.started) txt = `§e» ${firstGoal()}`;
  else if (s) txt = `§e» ${s.short}${stepProgress()}`;
  if (main) txt += ` §7(${Math.round(dist2(p.location, main))} бл.)`;
  if (txt) p.onScreenDisplay.setActionBar(txt);
}

// ── Borders & camps ─────────────────────────────────────────────────────────
export const inCamp = (p) => CAMPS.find((c) => c.land <= S.unlocked && dist2(p.location, c.pos) <= c.r && Math.abs(p.location.y - c.pos.y) < 6);
function borderTick(p) {
  const l = p.location;
  const zone = geo.zoneAt(l.x);
  const camp = CAMPS[Math.min(getP(p).camp ?? 0, S.unlocked)];
  if (Math.abs(l.z) > geo.Z_HALF + 3 || l.x < geo.X_MIN - 3 || l.x > geo.X_MAX + 3 || l.y < geo.G - 12) {
    p.teleport(camp.pos, { dimension: ow() });
    return;
  }
  if (zone > S.unlocked) {
    const r = geo.RIDGES[S.unlocked];
    const x = r.x0 - 3;
    p.teleport({ x: x + 0.5, y: ground(x, 0), z: 0.5 }, { dimension: ow(), facingLocation: { x: x - 10, y: ground(x, 0) + 1, z: 0.5 } });
    p.sendMessage("§7Путь закрыт. Сначала выполните главное задание этой земли.");
  }
}
function campTick(p, camp) {
  if (!camp) return;
  const d = getP(p);
  if (d.camp !== camp.land) {
    d.camp = camp.land;
    setP(p, d);
    p.setSpawnPoint({ dimension: ow(), ...camp.pos });
    title(p, " ", `§aЛагерь «${camp.name}» — здесь вы возрождаетесь`, 50);
    sound(p, "random.orb", 0.8);
  }
  if (system.currentTick % 60 < 20) p.addEffect("regeneration", 80, { amplifier: 0, showParticles: false });
  if (S.started && !S.done && system.currentTick % 100 < 20) restockWeapons(p);
}

// ── Victory ─────────────────────────────────────────────────────────────────
async function victory() {
  S.done = true;
  S.t1 = Date.now();
  save();
  for (const e of ow().getEntities({ tags: ["tpl_mob"] })) e.remove();
  world.setTimeOfDay(1000);
  const v = WORLD.victory ?? {};
  for (const pl of everyone()) {
    title(pl, v.title ?? "§6§lПобеда!", v.sub ?? "§eПриключение пройдено", 140);
    sound(pl, "random.totem");
    giveReward(pl, REWARDS.win);
  }
  tellAll(`${v.text ?? "§6§lПобеда!"} §7(${minutes(S.t0, S.t1)} мин)`);
  tellAll("§7Чтобы пройти всё заново: Дневник → «Начать заново».");
  hudDirty = true;
  for (let i = 0; i < 12; i++) {
    const p = everyone()[i % Math.max(1, everyone().length)];
    if (p) {
      try {
        p.dimension.spawnEntity("minecraft:fireworks_rocket", { x: p.location.x + rand(-6, 6), y: p.location.y + 1, z: p.location.z + rand(-6, 6) });
      } catch {}
    }
    await sleep(8);
  }
}

// ── Reset ───────────────────────────────────────────────────────────────────
let resetting = false;
export const isResetting = () => resetting;
export async function resetCampaign(by) {
  if (resetting) return;
  resetting = true;
  tellAll(`§e${by?.name ?? "Сервер"} начинает приключение заново. Подождите немного...`);
  try {
    for (const id in FIGHTS) if (isActive(id)) stopFight(id); // only running fights are in loaded chunks
    resetAllFights();
    await withWholeWorld((x0, x1) => {
      restoreDynamic(x0, x1);
      for (const tag of ["tpl_mob", "tpl_tmp"]) for (const e of ow().getEntities({ tags: [tag] })) e.remove();
    });
    S = fresh();
    applied.clear();
    save();
    world.setTimeOfDay(1000);
    for (const p of everyone()) onJoin(p);
    tellAll(`§aПриключение начинается заново! §7${firstGoal()}`);
    log(`campaign reset done, run ${S.run}`);
  } finally {
    resetting = false;
  }
}

// ── Main loop ───────────────────────────────────────────────────────────────
let tickN = 0;
function canStartFight(id) {
  const f = FIGHTS[id];
  if (S.fights[id] || f.land > S.unlocked) return false;
  if (f.trigger === "step") {
    const s = step();
    return s?.type === "fight" && s.fight === id;
  }
  if (f.trigger === "side") return SIDE.some((q) => q.type === "fight" && q.fight === id && sideOf(q.id).s === "active");
  return S.started;
}
function everySecond() {
  if (resetting) return;
  for (const p of everyone()) {
    try {
      if (!overworld(p)) continue;
      if (p.getGameMode() === GameMode.Survival) p.setGameMode(GameMode.Adventure);
      if (tickN % 5 === 0) mendGear(p);
      borderTick(p);
      campTick(p, inCamp(p));
      markerTick(p);
      const main = mainTarget(p.location);
      waypointTick(p, main, sideTarget(p.location));
      actionBarTick(p, main);
      const s = step();
      if (s?.type === "reach" && dist2(p.location, CAMPS[s.camp].pos) <= CAMPS[s.camp].r) finishStep();
      if (s?.type === "flag" && S.flags[s.flag]) finishStep(); // the flag was set before this step began
    } catch (e) {
      log(`player tick ${p.name}: ${e}\n${e?.stack}`);
    }
  }
  barrierTick();
  if (++tickN % 5 === 0) ensureNpcs();
  sidebarTick();
}

export function init() {
  load();
  const r = world.gameRules;
  r.keepInventory = true;
  r.doMobSpawning = false;
  r.mobGriefing = false;
  r.doFireTick = false;
  r.doWeatherCycle = false;
  r.doInsomnia = false;
  r.spawnRadius = 0;
  r.showCoordinates = true;
  r.pvp = false;
  r.projectilesCanBreakBlocks = false;
  r.tntExplodes = false;
  for (const cmd of ["gamerule locatorbar true", "gamerule playerwaypoints everyone"]) {
    try {
      ow().runCommand(cmd);
    } catch {}
  }
  world.setDefaultSpawnLocation({ x: Math.floor(CAMPS[0].pos.x), y: CAMPS[0].pos.y, z: Math.floor(CAMPS[0].pos.z) });
  for (const id in S.fights) markDone(id);
  for (const e of ow().getEntities({ tags: ["tpl_mob"] })) e.remove(); // monsters left from before a restart
  system.runInterval(everySecond, 20);
  system.runInterval(() => {
    if (!resetting && isBuilt()) tickFights(canStartFight);
  }, 10);
  for (const p of everyone()) onJoin(p);
  log(`campaign ready: chapter ${S.ch + 1}, step ${S.st + 1}, run ${S.run}`);
}

// for debug.js
export const debugSet = (ch, st, unlocked) => {
  S.ch = ch;
  S.st = st;
  S.unlocked = unlocked ?? Math.max(S.unlocked, CHAPTERS[ch]?.land ?? ch);
  S.started = true;
  S.done = false;
  S.t0 ||= Date.now();
  save();
};
export const debugState = () => JSON.stringify(S);
export { TALK, WORLD, SIDE, KIT, REWARDS, STEP_AT };
