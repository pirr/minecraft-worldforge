// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Fights from story.js FIGHTS: waves of monsters, bosses with phases, arenas that lock behind the party.
import { system, world } from "@minecraft/server";
import * as geo from "./geo.js";
import { FIGHTS } from "./story.js";
import { setBarrier } from "./gen.js";
import { log, ow, rand, mcId, title, sound, bar, everyone } from "./util.js";
import { bossAttach, bossDetach, bossPhase } from "./bossmoves.js";

const live = {}; // fight id -> runtime state
const doneFns = []; // every listener of a won fight (the campaign's first: it marks the fight and finishes its step)
/** Adds a listener of a won fight: onFightDone(fn) - fn(id, players) for every fight; onFightDone("id", fn) - fn(players) for
 * that fight only. Every listener runs (2026-12-09 sadko and khavro: a world's own onFightDone - khavro's in the per-fight
 * form - replaced the campaign's, and the fight steps never finished). */
export function onFightDone(a, b) {
  if (typeof a === "function") doneFns.push(a);
  else if (typeof a === "string" && typeof b === "function") doneFns.push((id, players) => id === a && b(players));
}

const AIRLIKE = new Set(["minecraft:air", "minecraft:water", "minecraft:short_grass", "minecraft:fern", "minecraft:snow_layer", "minecraft:waterlily", "minecraft:deadbush", "minecraft:web"]);

function findSpawn(cx, cz, spread = 2) {
  const d = ow();
  for (let i = 0; i < 12; i++) {
    const x = Math.floor(cx + (i === 0 ? 0 : rand(-spread, spread)));
    const z = Math.floor(cz + (i === 0 ? 0 : rand(-spread, spread)));
    let y = geo.G + geo.column(x, z).h + 1;
    try {
      // climb out of anything a structure or tree put there
      for (let k = 0; k < 8; k++) {
        const a = d.getBlock({ x, y, z });
        const b = d.getBlock({ x, y: y + 1, z });
        if (a && b && AIRLIKE.has(a.typeId) && AIRLIKE.has(b.typeId)) return { x: x + 0.5, y, z: z + 0.5 };
        y++;
      }
    } catch {}
  }
  return { x: cx + 0.5, y: geo.G + geo.column(Math.floor(cx), Math.floor(cz)).h + 1, z: cz + 0.5 };
}

const UNDEAD = new Set(["zombie", "husk", "drowned", "skeleton", "stray", "wither_skeleton", "zombie_villager", "bogged"]);

export function spawnMob(spec, loc, tag = "tpl_mob") {
  const d = ow();
  try {
    const e = d.spawnEntity(mcId(spec.type), loc, { initialPersistence: true });
    e.addTag("tpl_mob");
    if (tag !== "tpl_mob") e.addTag(tag);
    if (spec.name) e.nameTag = spec.name;
    for (const [slot, item] of spec.equip ?? []) {
      try {
        e.runCommand(`replaceitem entity @s ${slot} 0 ${item}`);
      } catch (err) {
        log(`equip ${item}: ${err}`);
      }
    }
    const long = 20 * 60 * 30;
    if (UNDEAD.has(spec.type)) e.addEffect("fire_resistance", long, { showParticles: false }); // no burning at dawn
    for (const [eff, amp] of spec.effects ?? []) e.addEffect(eff, long, { amplifier: amp, showParticles: false });
    if (spec.hp) {
      e.addEffect("health_boost", long, { amplifier: spec.hp - 1, showParticles: false });
      system.runTimeout(() => {
        try {
          const h = e.getComponent("minecraft:health");
          h?.setCurrentValue(h.effectiveMax);
        } catch {}
      }, 2);
    }
    let horse;
    if (spec.rider) {
      try {
        horse = d.spawnEntity(mcId(spec.rider), loc, { initialPersistence: true });
        horse.addTag("tpl_mob");
        horse.addTag("tpl_horse");
        if (tag !== "tpl_mob") horse.addTag(tag);
        horse.addEffect("fire_resistance", long, { showParticles: false });
        horse.getComponent("minecraft:rideable")?.addRider(e);
      } catch (err) {
        log(`rider: ${err}`);
      }
    }
    try {
      d.spawnParticle("minecraft:large_explosion", { x: loc.x, y: loc.y + 1, z: loc.z });
    } catch {}
    return { mob: e, horse };
  } catch (err) {
    log(`spawn ${spec.type} failed: ${err}`);
    return {};
  }
}

const alive = (e) => {
  try {
    if (!e || !e.isValid) return false;
    const h = e.getComponent("minecraft:health");
    return !h || h.currentValue > 0;
  } catch {
    return false;
  }
};

export function spawnGroup(specs, points, nPlayers, tag) {
  const scale = 1 + 0.5 * Math.max(0, nPlayers - 1);
  const mobs = [];
  const horses = [];
  let k = rand(0, points.length - 1);
  for (const spec of specs) {
    const count = spec.hp ? spec.count ?? 1 : Math.max(1, Math.round((spec.count ?? 1) * scale));
    for (let i = 0; i < count; i++) {
      // a point can be in a chunk nobody is near (not ticking): then try the next one
      for (let tries = 0; tries < Math.min(4, points.length); tries++) {
        const [px, pz] = points[k++ % points.length];
        const r = spawnMob(spec, findSpawn(px, pz), tag);
        if (r.horse) horses.push(r.horse);
        if (r.mob) {
          mobs.push(r.mob);
          break;
        }
      }
    }
  }
  return { mobs, horses };
}

// ── Fight runtime ───────────────────────────────────────────────────────────
const fresh = () => ({ s: "idle", wave: -1, mobs: [], horses: [], nextAt: 0, boss: null, phase: 0, readyAt: 0, away: 0, check: 0, far: new Map() });
export const fightState = (id) => (live[id] ??= fresh());
export const isActive = (id) => fightState(id).s === "active";
const resumeAt = {}; // fight id -> wave to restart from after the party walked away mid-fight
const resumeHp = {}; // fight id -> the boss's health share when the party walked away (a restart keeps it)

const near = (p, f, extra = 0) => p.dimension.id === "minecraft:overworld" && Math.hypot(p.location.x - f.center[0], p.location.z - f.center[1]) <= f.radius + extra;
const playersNear = (f, extra = 0) => everyone().filter((p) => near(p, f, extra));
const flat = (a, x, z) => Math.hypot(a.x - x, a.z - z);
function nearestPlayer(loc, players) {
  let best;
  let bd = Infinity;
  for (const p of players) {
    const d = flat(p.location, loc.x, loc.z);
    if (d < bd) [best, bd] = [p, d];
  }
  return [best, bd];
}
/** Keeps a point inside the playable part of the fight's land. */
function clampToLand(f, x, z) {
  const L = geo.LANDS[f.land];
  return [Math.max(L.x0 + 3, Math.min(L.x1 - 4, x)), Math.max(-geo.Z_HALF + 4, Math.min(geo.Z_HALF - 4, z))];
}

/** Where a wave comes from: the fight's spawn points the party is close to, or else around the party. */
function wavePoints(f, players) {
  const close = f.spawns.filter(([x, z]) => players.some((p) => flat(p.location, x, z) <= 28));
  if (close.length) return close;
  const pts = [];
  for (const p of players)
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * 2 * Math.PI;
      pts.push(clampToLand(f, p.location.x + 14 * Math.cos(a), p.location.z + 14 * Math.sin(a)));
    }
  return pts;
}

export function startFight(id) {
  const f = FIGHTS[id];
  const st = fightState(id);
  if (st.s === "active") return;
  Object.assign(st, fresh(), { s: "active", nextAt: system.currentTick + 30 });
  if (!f.boss && resumeAt[id] > 0) st.wave = resumeAt[id] - 1; // the next wave to spawn is the unfinished one
  if (f.arena) {
    setBarrier(f.arena.barrier, true);
    pullIn(f);
  }
  if (f.night) world.setTimeOfDay(13800);
  const ps = playersNear(f, 30);
  for (const p of ps) {
    if (f.boss) {
      title(p, f.boss.name, f.arena ? "§7Пути назад нет!" : "§7приближается...", 60);
      sound(p, "mob.wither.spawn", 0.8);
    } else {
      title(p, " ", "§cВраги приближаются!", 40);
      sound(p, "raid.horn");
    }
  }
}

/** Removes the fight's monsters and opens its arena (players left or campaign reset). */
export function stopFight(id, done = false) {
  const f = FIGHTS[id];
  const st = fightState(id);
  if (!done && f.boss && alive(st.boss)) {
    try {
      const h = st.boss.getComponent("minecraft:health");
      resumeHp[id] = h.currentValue / h.effectiveMax;
    } catch {}
  }
  bossDetach(id);
  for (const e of [...st.mobs, ...st.horses, st.boss]) {
    try {
      if (e?.isValid) e.remove();
    } catch {}
  }
  if (f.arena) setBarrier(f.arena.barrier, false); // if nobody is near, the campaign opens it later
  if (!done && !f.boss) resumeAt[id] = Math.max(0, st.wave);
  Object.assign(st, fresh(), { s: done ? "done" : "idle" });
}
export function resetAllFights() {
  for (const id in live) live[id] = fresh();
  for (const id in resumeAt) delete resumeAt[id];
}
export function markDone(id) {
  fightState(id).s = "done";
}

function pullIn(f) {
  const z = geo.zoneAt(f.center[0]);
  everyone().forEach((p, k) => {
    if (p.dimension.id !== "minecraft:overworld") return;
    if (geo.zoneAt(p.location.x) !== z) return;
    if (Math.hypot(p.location.x - f.center[0], p.location.z - f.center[1]) <= f.arena.r) return;
    try {
      const [ex, ez] = f.arena.entry;
      const s = findSpawn(ex + (k % 3) - 1, ez);
      p.teleport(s, { facingLocation: { x: f.center[0], y: s.y + 1, z: f.center[1] } });
      p.sendMessage("§7Вы сражаетесь вместе с отрядом — путь назад закрыт до победы!");
    } catch {}
  });
}

function bossTick(id, f, st, inside, now) {
  if (!st.boss) {
    if (now < st.nextAt) return;
    const b = f.boss;
    const r = spawnMob(b, findSpawn(b.at[0], b.at[1]));
    if (!r.mob) return finish(id, f, st, inside);
    st.boss = r.mob;
    st.boss.addTag("tpl_boss");
    if (r.horse) st.horses.push(r.horse);
    st.readyAt = now + 40;
    if (b.moves || b.heads) st.mobs.push(...bossAttach(id, f, st.boss)); // heads belong to the fight (not strays)
    const keep = resumeHp[id];
    if (keep && keep < 1)
      system.runTimeout(() => {
        try {
          const h = st.boss.getComponent("minecraft:health");
          h.setCurrentValue(Math.max(1, h.effectiveMax * keep));
          for (const p of inside) p.sendMessage("§7Босс не успел оправиться - бой продолжается с того же места.");
        } catch {}
      }, 5);
    return;
  }
  st.mobs = st.mobs.filter(alive);
  if (!alive(st.boss)) return finish(id, f, st, inside);
  const h = st.boss.getComponent("minecraft:health");
  const frac = h ? h.currentValue / h.effectiveMax : 1;
  const phases = f.boss.phases ?? [];
  while (now >= st.readyAt && st.phase < phases.length && frac <= phases[st.phase].at) {
    const ph = phases[st.phase++];
    bossPhase(id);
    for (const p of inside) {
      title(p, " ", `§c${ph.msg}`, 40);
      sound(p, "mob.evocation_illager.prepare_summon");
    }
    const g = spawnGroup(ph.adds ?? [], f.spawns, inside.length);
    st.mobs.push(...g.mobs);
    st.horses.push(...g.horses);
    for (const [eff, amp] of ph.effects ?? []) st.boss.addEffect(eff, 20 * 60 * 30, { amplifier: amp, showParticles: true });
  }
  if (now >= st.check) {
    st.check = now + 100;
    const lim = f.arena?.r ?? f.radius + 8;
    const [bx, bz] = f.boss.at;
    try {
      const l = st.boss.location;
      if (Math.hypot(l.x - f.center[0], l.z - f.center[1]) > lim) st.boss.teleport(findSpawn(bx, bz));
    } catch {}
  }
}

// Wave monsters go for the party. Their own AI only notices players nearby (skeletons ~16 blocks,
// and only in sight), so one that keeps away from everybody steps out of a puff of smoke next to
// the party. Nobody has to search the whole land for the last zombie.
const HUNT_NEAR = 14; // closer than this the monster's own AI is left alone
const HUNT_TP = 32; // farther than this it is brought over at once
const HUNT_CHECKS = 4; // ...otherwise after this many checks (2 s apart) still far away

function bringTo(f, m, body, p) {
  const from = body.location;
  const pl = p.location;
  const k = 10 / Math.max(1, flat(from, pl.x, pl.z)); // 10 blocks from the player, on the monster's side
  const [x, z] = clampToLand(f, pl.x + (from.x - pl.x) * k, pl.z + (from.z - pl.z) * k);
  const to = findSpawn(x, z, 2);
  try {
    ow().spawnParticle("minecraft:large_explosion", { x: from.x, y: from.y + 1, z: from.z });
  } catch {}
  body.teleport(to, { facingLocation: { x: pl.x, y: to.y + 1, z: pl.z } });
  if (body !== m && m.getComponent("minecraft:riding")?.entityRidingOn?.id !== body.id) {
    m.teleport(to);
    body.getComponent("minecraft:rideable")?.addRider(m);
  }
  try {
    ow().spawnParticle("minecraft:large_explosion", { x: to.x, y: to.y + 1, z: to.z });
  } catch {}
}
function huntTick(f, st, inside) {
  const seen = new Set();
  for (const m of st.mobs) {
    try {
      const body = m.getComponent("minecraft:riding")?.entityRidingOn ?? m;
      const [p, d] = nearestPlayer(body.location, inside);
      seen.add(m.id);
      if (!p || d <= HUNT_NEAR) {
        st.far.delete(m.id);
        continue;
      }
      const n = (st.far.get(m.id) ?? 0) + 1;
      st.far.set(m.id, n);
      if (d > HUNT_TP || n >= HUNT_CHECKS) {
        st.far.delete(m.id);
        bringTo(f, m, body, p);
      }
    } catch {}
  }
  for (const k of st.far.keys()) if (!seen.has(k)) st.far.delete(k);
}

function waveTick(id, f, st, inside, now) {
  st.mobs = st.mobs.filter(alive);
  if (st.mobs.length > 0) {
    if (now >= st.check) {
      st.check = now + 40;
      huntTick(f, st, inside);
    }
    if (st.mobs.length <= 3 && now % 20 < 10) {
      // the last few are marked so they are easy to spot
      for (const m of st.mobs) {
        try {
          const l = m.location;
          ow().spawnParticle("minecraft:villager_angry", { x: l.x, y: l.y + 2.4, z: l.z });
        } catch {}
      }
    }
    return;
  }
  if (st.wave >= 0 && st.nextAt === 0) {
    if (st.wave + 1 < f.waves.length) {
      st.nextAt = now + 60;
      for (const p of inside) p.sendMessage("§eВолна отбита!§f Враги снова идут...");
    } else return finish(id, f, st, inside);
  }
  if (st.nextAt && now >= st.nextAt) {
    st.wave++;
    st.nextAt = 0;
    st.check = now + 40;
    const g = spawnGroup(f.waves[st.wave], wavePoints(f, inside), Math.max(1, inside.length));
    st.mobs = g.mobs;
    st.horses.push(...g.horses);
    if (f.waves.length > 1) for (const p of inside) p.sendMessage(`§c[Бой]§f Волна ${st.wave + 1}/${f.waves.length}`);
  }
}

function finish(id, f, st, inside) {
  bossDetach(id);
  delete resumeHp[id];
  for (const e of [...st.mobs, ...st.horses]) {
    try {
      if (e?.isValid) e.remove();
    } catch {}
  }
  if (f.arena) setBarrier(f.arena.barrier, false);
  if (f.night) world.setTimeOfDay(1000);
  Object.assign(st, fresh(), { s: "done" });
  delete resumeAt[id];
  for (const p of inside) sound(p, f.boss ? "random.totem" : "random.levelup");
  for (const fn of doneFns) {
    try {
      fn(id, inside);
    } catch (e) {
      log(`fight done hook ${id}: ${e}\n${e?.stack}`);
    }
  }
}

// Monsters that belong to no running fight (left behind in a chunk that unloaded, or from before a
// restart) are removed when they show up again: seen twice, 5 s apart.
let strays = new Set();
function sweepStrays() {
  const mine = new Set();
  for (const id in live) for (const e of [...live[id].mobs, ...live[id].horses, live[id].boss]) if (e) mine.add(e.id);
  const next = new Set();
  for (const e of ow().getEntities({ tags: ["tpl_mob"], excludeTags: ["tpl_band"] })) {
    if (mine.has(e.id)) continue;
    if (!strays.has(e.id)) {
      next.add(e.id);
      continue;
    }
    try {
      ow().spawnParticle("minecraft:large_explosion", e.location);
      e.remove();
    } catch {}
  }
  strays = next;
}

/** The campaign's fight loop, called every 10 ticks (campaign.js only: a second caller starts fights out of turn). canStart(id) decides whether an idle fight may begin. */
export function tickFights(canStart) {
  const now = system.currentTick;
  if (now % 100 < 10) sweepStrays();
  for (const id in FIGHTS) {
    const f = FIGHTS[id];
    const st = fightState(id);
    if (st.s === "done") continue;
    if (st.s === "idle") {
      if (f.trigger === "manual") continue;
      if (!canStart(id)) continue;
      const trig = f.arena ? (p) => Math.hypot(p.location.x - f.center[0], p.location.z - f.center[1]) <= f.arena.r - 2 : (p) => near(p, f);
      if (everyone().some((p) => p.dimension.id === "minecraft:overworld" && trig(p))) startFight(id);
      continue;
    }
    // active
    const inside = playersNear(f, 24);
    if (inside.length === 0) {
      if ((st.away += 10) >= 600) {
        stopFight(id);
        log(`fight ${id} abandoned`);
      }
      continue;
    }
    st.away = 0;
    if (f.arena) pullIn(f);
    if (f.boss) bossTick(id, f, st, inside, now);
    else waveTick(id, f, st, inside, now);
  }
}

/** Boss health bar text for a player standing in a boss fight, if any. */
export function bossBarFor(player) {
  for (const id in live) {
    const st = live[id];
    const f = FIGHTS[id];
    if (st.s !== "active" || !f.boss || !st.boss) continue;
    if (!near(player, f, 10)) continue;
    try {
      const h = st.boss.getComponent("minecraft:health");
      if (!h) continue;
      return `${f.boss.name}§r  ${bar(h.currentValue / h.effectiveMax)}  §f${Math.ceil(h.currentValue)}/${Math.ceil(h.effectiveMax)}`;
    } catch {}
  }
  return undefined;
}

/** True while an arena fight is running in that land (no night riders then). */
export const arenaFightIn = (land) => Object.keys(live).some((id) => live[id].s === "active" && FIGHTS[id].arena && FIGHTS[id].land === land);
export const aliveCount = (id) => fightState(id).mobs.filter(alive).length + (alive(fightState(id).boss) ? 1 : 0);
/** Where the closest monster of a running fight is, for the locator waypoint. */
export function nearestEnemy(id, from) {
  const st = fightState(id);
  let best;
  let bd = Infinity;
  for (const e of [...st.mobs, st.boss]) {
    if (!alive(e)) continue;
    const l = e.location;
    const d = flat(from, l.x, l.z);
    if (d < bd) [best, bd] = [{ x: l.x, y: l.y, z: l.z }, d];
  }
  return best;
}
