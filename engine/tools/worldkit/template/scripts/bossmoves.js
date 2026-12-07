// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Boss moves (07-fights.md "Boss moves"): a boss that shows each attack before it lands, can be hurt
// only in windows (after a move, stunned against a wall, or in its weak points), keeps its health when
// the party retreats, brings the fallen back to the arena and drops food between phases.
//
// story.js FIGHTS.x.boss gets (all optional):
//   moves: ["slam", "breath", "charge"] or [{ kind, ...options }]   used in turn, one every `every` s
//   every: 6            seconds between moves
//   guard: true         invulnerable except in windows (default true when there are moves or heads)
//   melee: false        no melee hits: all damage comes from the shown moves (default false with moves)
//   heads: { type, count, name, ring, height }   weak points round the body: the body can't be hurt
//                       while one lives; a head breathes fire, then sinks tired and can be hit
//   respawn: [x, z]     whoever dies in this fight comes back here (inside the arena)
//   heal: { id, n }     food dropped in the middle at every phase
// Move options (defaults): slam { radius 3, warn 30, damage 4, open 60 } - a circle under a player,
//   then a blow; breath { length 10, width 1.5, warn 30, damage 3, fire 3, open 60 } - a line of fire
//   from the boss (or a head); a pillar or wall between you and the mouth shields you;
//   charge { speed 0.9, max 20, warn 30, damage 4, stun 120 } - a dash along a shown line; into a wall
//   and the boss is stunned (a window); a miss gives a short one.
import { system, world, ItemStack } from "@minecraft/server";
import { log, ow, title, sound, everyone, PFX, mcId } from "./util.js";
import { spawnMob } from "./combat.js";

const runs = {}; // fight id -> run state
const LONG = 20 * 60 * 30;
const DEF = {
  slam: { radius: 3, warn: 30, damage: 4, open: 60 },
  breath: { length: 10, width: 1.5, warn: 30, damage: 3, fire: 3, open: 60 },
  charge: { speed: 0.9, max: 20, warn: 30, damage: 4, stun: 120 },
};
export const BOSS_MOVES = DEF;
const moveOf = (m) => (typeof m === "string" ? { kind: m, ...DEF[m] } : { ...DEF[m.kind], ...m });

const ok = (e) => {
  try {
    return !!e && e.isValid && (e.getComponent("minecraft:health")?.currentValue ?? 1) > 0;
  } catch {
    return false;
  }
};
const fx = (id, l) => {
  try {
    ow().spawnParticle(id, l);
  } catch {}
};
const guard = (e, on) => {
  try {
    if (on) e.addEffect("resistance", 40, { amplifier: 255, showParticles: false });
    else e.removeEffect("resistance");
  } catch {}
};
const hit = (p, dmg, from, kx, kz, fire = 0) => {
  try {
    p.applyDamage(dmg, { cause: "entityAttack", damagingEntity: from });
  } catch {
    try {
      p.applyDamage(dmg);
    } catch {}
  }
  try {
    p.applyKnockback({ x: kx * 1.2, z: kz * 1.2 }, 0.35);
  } catch {
    try {
      p.applyKnockback(kx, kz, 1.2, 0.35);
    } catch {}
  }
  if (fire)
    try {
      p.setOnFire(fire, true);
    } catch {}
};
const solid = (l) => {
  try {
    const b = ow().getBlock({ x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) });
    return !!b && !b.isAir && !b.isLiquid && !/carpet|grass|flower|torch|button|plate|snow_layer|fern/.test(b.typeId);
  } catch {
    return false;
  }
};

function players(r) {
  const c = r.f.center, lim = (r.f.arena?.r ?? r.f.radius) + 2;
  return everyone().filter((p) => p.dimension.id === "minecraft:overworld" && Math.hypot(p.location.x - c[0], p.location.z - c[1]) <= lim);
}
const yawDir = (e) => {
  const y = ((e.getRotation?.().y ?? 0) * Math.PI) / 180;
  return { x: -Math.sin(y), z: Math.cos(y) };
};

/** combat.js: the boss spawned. Returns the head entities (they belong to the fight). */
export function bossAttach(id, f, boss) {
  const b = f.boss;
  const moves = (b.moves ?? []).map(moveOf);
  const r = (runs[id] = { id, f, b, boss, moves, k: 0, heads: [], nextAt: system.currentTick + 60, move: null, openUntil: 0, fallen: false });
  if (b.melee === false || (b.melee === undefined && moves.length)) {
    try {
      boss.addEffect("weakness", LONG, { amplifier: 255, showParticles: false });
    } catch {}
  }
  if (b.heads) {
    const n = b.heads.count ?? 3;
    for (let i = 0; i < n; i++) {
      const { mob } = spawnMob({ type: b.heads.type, name: b.heads.name ?? "§cГолова" }, headPos(r, i, n));
      if (!mob) continue;
      mob.addTag(`${PFX}_head`);
      mob.addTag(`${PFX}_head${i}`);
      r.heads.push({ e: mob, i, openUntil: 0, dead: false });
    }
  }
  r.base = boss.nameTag;
  log(`boss ${id}: ${moves.map((m) => m.kind).join(", ") || "no moves"}${r.heads.length ? `, ${r.heads.length} heads` : ""}`);
  return r.heads.map((h) => h.e);
}
/** combat.js: the fight ended or stopped. */
export function bossDetach(id) {
  const r = runs[id];
  if (!r) return;
  for (const h of r.heads)
    try {
      if (h.e?.isValid) h.e.remove();
    } catch {}
  delete runs[id];
}
/** combat.js: a phase began - drop the food in the middle. */
export function bossPhase(id) {
  const r = runs[id];
  const heal = r?.b.heal;
  if (!heal) return;
  try {
    const l = { x: r.f.center[0] + 0.5, y: r.boss.location.y + 1, z: r.f.center[1] + 0.5 };
    ow().spawnItem(new ItemStack(mcId(heal.id), heal.n ?? 1), l);
    for (const p of players(r)) p.sendMessage("§aВ центре арены - еда! Подкрепитесь.");
  } catch (e) {
    log(`boss ${id}: heal drop ${e}`);
  }
}
export const bossRun = (id) => runs[id];

function headPos(r, i, n) {
  const l = r.boss.location, d = yawDir(r.boss);
  const side = { x: -d.z, z: d.x };
  const t = n === 1 ? 0 : i / (n - 1) - 0.5;
  const ring = r.b.heads?.ring ?? 2.5, up = r.b.heads?.height ?? 3;
  const tired = system.currentTick < (r.heads[i]?.openUntil ?? 0);
  return {
    x: l.x + d.x * ring * Math.cos(t * 2) + side.x * ring * Math.sin(t * 2.4),
    y: l.y + (tired ? 0.2 : up),
    z: l.z + d.z * ring * Math.cos(t * 2) + side.z * ring * Math.sin(t * 2.4),
  };
}

function setOpen(r, ticks, why) {
  r.openUntil = Math.max(r.openUntil, system.currentTick + ticks);
  for (const p of players(r)) title(p, " ", `§e${why} §f- бей!`, 30);
}

function startMove(r, now, ps) {
  const m = r.moves[r.k++ % r.moves.length];
  const target = ps[Math.floor(Math.random() * ps.length)];
  const tl = target.location;
  let src = r.boss.location, head;
  if (m.kind === "breath") {
    const live = r.heads.filter((h) => !h.dead && ok(h.e));
    if (live.length) {
      head = live[Math.floor(Math.random() * live.length)];
      src = head.e.location;
    }
  }
  const dx = tl.x - src.x, dz = tl.z - src.z, len = Math.hypot(dx, dz) || 1;
  r.move = { m, at: now + m.warn, target: { x: tl.x, y: tl.y, z: tl.z }, src: { x: src.x, y: src.y, z: src.z }, dir: { x: dx / len, z: dz / len }, head, hitIds: new Set(), went: 0 };
  sound(target, m.kind === "charge" ? "mob.ravager.roar" : m.kind === "breath" ? "mob.blaze.breathe" : "mob.ravager.stun", 0.8);
  if (r.k <= r.moves.length) for (const p of ps) p.sendMessage(`§7${{ slam: "Красный круг под ногами - отбегай!", breath: "Голова набирает огонь - уйди с огненной линии или спрячься за столб!", charge: "Бросок по светящейся линии - отпрыгни в сторону! Врежется в стену - оглушится." }[m.kind]}`);
}

function showMove(r, now) {
  const { m, target, src, dir } = r.move;
  if (now % 4) return;
  if (m.kind === "slam")
    for (let a = 0; a < 16; a++) fx("minecraft:villager_angry", { x: target.x + m.radius * Math.cos((a * Math.PI) / 8), y: target.y + 0.3, z: target.z + m.radius * Math.sin((a * Math.PI) / 8) });
  else {
    const L = m.kind === "breath" ? m.length : m.max;
    for (let s = 1; s <= L; s++) fx(m.kind === "breath" ? "minecraft:basic_flame_particle" : "minecraft:endrod", { x: src.x + dir.x * s, y: (m.kind === "breath" ? target.y : src.y) + 0.4, z: src.z + dir.z * s });
  }
}

function resolveMove(r, now, ps) {
  const { m, target, src, dir, head } = r.move;
  if (m.kind === "slam") {
    fx("minecraft:large_explosion", target);
    for (const p of ps) {
      const d = Math.hypot(p.location.x - target.x, p.location.z - target.z);
      if (d <= m.radius) {
        hit(p, m.damage, r.boss, (p.location.x - target.x) / (d || 1), (p.location.z - target.z) / (d || 1));
        log(`boss ${r.id}: slam hit ${p.name}`);
      }
    }
    for (const p of ps) sound(p, "random.explode", 0.8, 0.6);
    if (!r.heads.some((h) => !h.dead)) setOpen(r, m.open, "Увязло после удара");
    r.move = null;
  } else if (m.kind === "breath") {
    const from = head && ok(head.e) ? head.e.location : src;
    for (const p of ps) {
      const vx = p.location.x - from.x, vz = p.location.z - from.z;
      const along = vx * dir.x + vz * dir.z, across = Math.abs(vx * dir.z - vz * dir.x);
      if (along < 0 || along > m.length || across > m.width) continue;
      let covered = false;
      for (let s = 1; s < along; s += 0.5) if (solid({ x: from.x + dir.x * s, y: p.location.y + 1, z: from.z + dir.z * s })) covered = true;
      if (covered) {
        log(`boss ${r.id}: breath - ${p.name} behind cover`);
        continue;
      }
      hit(p, m.damage, r.boss, dir.x, dir.z, m.fire);
      log(`boss ${r.id}: breath hit ${p.name}`);
    }
    for (let s = 1; s <= m.length; s++) fx("minecraft:basic_flame_particle", { x: from.x + dir.x * s, y: target.y + 0.6, z: from.z + dir.z * s });
    if (head) {
      head.openUntil = now + m.open;
      for (const p of ps) title(p, " ", "§eГолова устала и опустилась §f- руби её!", 30);
      log(`boss ${r.id}: head ${head.i} open`);
    } else if (!r.heads.some((h) => !h.dead)) setOpen(r, m.open, "Огонь иссяк");
    r.move = null;
  } else if (m.kind === "charge") {
    // the dash itself runs tick by tick in chargeStep
    r.move.dashing = true;
  }
}

function chargeStep(r, now, ps) {
  const mv = r.move, { m, dir } = mv;
  const b = r.boss.location;
  const next = { x: b.x + dir.x * m.speed, y: b.y, z: b.z + dir.z * m.speed };
  const ahead = { x: b.x + dir.x * 1.8, y: b.y + 1, z: b.z + dir.z * 1.8 };
  for (const p of ps) {
    if (mv.hitIds.has(p.id)) continue;
    if (Math.hypot(p.location.x - b.x, p.location.z - b.z) < 1.8) {
      mv.hitIds.add(p.id);
      hit(p, m.damage, r.boss, -dir.z, dir.x);
      log(`boss ${r.id}: charge hit ${p.name}`);
    }
  }
  if (solid(ahead)) {
    fx("minecraft:large_explosion", ahead);
    for (const p of ps) sound(p, "random.anvil_land", 0.6);
    r.stunUntil = now + m.stun;
    setOpen(r, m.stun, "Врезалась в стену и оглушена");
    log(`boss ${r.id}: charge into a wall - stunned`);
    r.move = null;
    return;
  }
  mv.went += m.speed;
  if (mv.went >= m.max) {
    setOpen(r, 20, "Промахнулась");
    log(`boss ${r.id}: charge missed`);
    r.move = null;
    return;
  }
  try {
    r.boss.teleport(next, { facingLocation: { x: next.x + dir.x * 4, y: next.y, z: next.z + dir.z * 4 } });
  } catch {}
}

function tick() {
  const now = system.currentTick;
  for (const id in runs) {
    const r = runs[id];
    if (!ok(r.boss)) continue;
    const ps = players(r);
    // heads follow the body; the dead ones are counted
    const n = r.heads.length;
    for (const h of r.heads) {
      if (h.dead) continue;
      if (!ok(h.e)) {
        h.dead = true;
        const left = r.heads.filter((x) => !x.dead).length;
        for (const p of ps) title(p, left ? `§aГолова срублена! §f${n - left}/${n}` : "§aВсе головы срублены!", left ? "§7Руби остальные" : "§eТеперь бей само тело!", 40);
        for (const p of ps) sound(p, "random.anvil_break", 0.8);
        log(`boss ${id}: head ${h.i} down, ${left} left`);
        continue;
      }
      try {
        const t = ps[0]?.location;
        h.e.teleport(headPos(r, h.i, n), t ? { facingLocation: { x: t.x, y: t.y + 1, z: t.z } } : undefined);
      } catch {}
      guard(h.e, now >= h.openUntil);
      if (now < h.openUntil && now % 6 === 0) fx("minecraft:villager_happy", { ...h.e.location, y: h.e.location.y + 1 });
    }
    // the body: guarded while heads live, or outside its windows
    const headsLeft = r.heads.some((h) => !h.dead);
    // with heads: guarded while one lives, then open for good; without: guarded outside the windows
    const guarded = (r.b.guard ?? (r.moves.length > 0 || n > 0)) && (n > 0 ? headsLeft : now >= r.openUntil);
    guard(r.boss, guarded);
    try {
      const tag = guarded ? r.base : `${r.base} §e(бей!)`;
      if (r.boss.nameTag !== tag) r.boss.nameTag = tag;
    } catch {}
    if (!guarded && now % 6 === 0) fx("minecraft:villager_happy", { ...r.boss.location, y: r.boss.location.y + 2 });
    if (r.stunUntil && now < r.stunUntil) {
      try {
        r.boss.addEffect("slowness", 10, { amplifier: 10, showParticles: false });
      } catch {}
      continue;
    }
    if (!ps.length || !r.moves.length) continue;
    if (r.move) {
      if (now < r.move.at) showMove(r, now);
      else if (r.move.dashing) chargeStep(r, now, ps);
      else resolveMove(r, now, ps);
      continue;
    }
    if (now >= r.nextAt && now >= r.openUntil) {
      r.nextAt = now + (r.b.every ?? 6) * 20;
      startMove(r, now, ps);
    }
  }
}
system.runInterval(tick, 2);

// the fallen come back to the arena while its boss fight runs
world.afterEvents.playerSpawn.subscribe((e) => {
  if (e.initialSpawn) return;
  for (const id in runs) {
    const at = runs[id].b.respawn;
    if (!at) continue;
    system.runTimeout(() => {
      try {
        const y = e.player.dimension.getTopmostBlock?.({ x: at[0], z: at[1] })?.location.y;
        e.player.teleport({ x: at[0] + 0.5, y: (y ?? e.player.location.y) + 1, z: at[1] + 0.5 });
        title(e.player, "§6Снова в бой!", "§7Босс ждёт", 40);
      } catch {}
    }, 10);
    return;
  }
});
