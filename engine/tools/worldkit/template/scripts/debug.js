// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Test commands, from the console: scriptevent tpl:dbg <command>   (tools/worldkit/dbg.sh <command>)
//   state | step | selftest | goto <chapter> <step> | tp <site> | tp <x> <y> <z> | fight <id> | win
//   press <fixture id> | answer <npc> <choice> | flag <id> | col <x> <z> | map [x0 x1] | mobs | gear
//   journal | reset | regen
import { world } from "@minecraft/server";
import * as geo from "./geo.js";
import { log, ow, loadArea, unloadArea, sleep, everyone, makeItem } from "./util.js";
import { BARRIERS, MARKERS, FIXTURES, generateWorld, repairWorld } from "./gen.js";
import { NPCS, FIGHTS, CAMPS, CHAPTERS } from "./story.js";
import * as C from "./campaign.js";
import { startFight, fightState, spawnMob } from "./combat.js";
import { bossRun } from "./bossmoves.js";
import { openJournal } from "./menus.js";
import { pressFixture, handlerGroups } from "./hooks.js";

export async function runDebug(msg, who) {
  const [cmd, ...args] = msg.split(/\s+/);
  try {
    switch (cmd) {
      case "state":
        return log(`state: ${C.debugState()}`);
      case "step":
        return log(`step ${C.stepKey()}: ${C.step()?.short ?? "(none)"}${C.step()?.flag && C.flagProgressOf?.(C.step().flag) ? ` | progress "${C.flagProgressOf(C.step().flag)}"` : ""} | camps unlocked ${C.state().unlocked} | done ${C.state().done} | flags ${Object.keys(C.state().flags).join(",")} | fights ${Object.keys(C.state().fights).join(",")}`);
      case "selftest":
        return await selfTest();
      case "map":
        return await mapDump(Number(args[0] ?? geo.GEN_X0), Number(args[1] ?? geo.GEN_X1));
      case "goto":
        C.debugSet(Number(args[0]), Number(args[1]), args[2] !== undefined ? Number(args[2]) : undefined);
        return log(`now at ${C.stepKey()}: ${C.step()?.short}`);
      case "tp": {
        const s = geo.SITES[args[0]];
        const target = s ? geo.site(args[0]) : { x: Number(args[0]), y: Number(args[1]), z: Number(args[2]) };
        for (const p of everyone()) p.teleport(target, { dimension: ow() });
        return log(`teleported ${everyone().length} players to ${JSON.stringify(target)}`);
      }
      case "fight":
        startFight(args[0]);
        return log(`fight ${args[0]}: ${fightState(args[0]).s}`);
      case "win":
        for (const e of ow().getEntities({ tags: ["tpl_mob"] })) e.kill();
        return log("killed all fight monsters");
      case "press":
        return log(pressFixture(args[0]));
      case "answer": {
        // the button a player would press in the NPC's form: 0 = first
        const ok = C.completeTalk(everyone()[0], args[0], Number(args[1] ?? 0));
        return log(`answer ${args[0]} ${args[1] ?? 0}: ${ok ? "accepted" : "not accepted (wrong answer, or not this NPC's step)"} - now ${C.stepKey()}`);
      }
      case "flag":
        C.setFlag(args[0]);
        return log(`flags: ${Object.keys(C.state().flags).join(",")}`);
      case "journal":
        return openJournal(everyone()[0]);
      case "col": {
        const x = Number(args[0]);
        const z = Number(args[1]);
        await loadArea("tpl_col", { x: x - 32, z: z - 32 }, { x: x + 32, z: z + 32 }, 30);
        let s = "";
        for (let y = geo.G - 2; y < geo.G + 60; y++) {
          const t = ow().getBlock({ x, y, z })?.typeId?.replace("minecraft:", "");
          if (t && t !== "air") s += `${y}:${t} `;
        }
        const c = geo.column(x, z);
        await unloadArea("tpl_col");
        return log(`col ${x} ${z}: map h=${c.h} (y ${geo.G + c.h}) kind=${c.kind}${c.fluid ? ` ${c.fluid} to y ${geo.G + c.fluidTop}` : ""} | ${s}`);
      }
      case "mobs": {
        const ps = everyone();
        const rows = ow().getEntities({ tags: ["tpl_mob"] }).map((e) => {
          const l = e.location;
          const d = Math.min(...ps.map((p) => Math.hypot(p.location.x - l.x, p.location.z - l.z)));
          return `${e.typeId.replace("minecraft:", "")}@${Math.round(l.x)},${Math.round(l.z)} d=${d.toFixed(1)}`;
        });
        return log(`mobs ${rows.length}: ${rows.join(" | ")}`);
      }
      case "boss": {
        // boss moves state: health of the body and each head, guarded or open, the move in progress
        const hp = (e) => {
          try {
            const h = e.getComponent("minecraft:health");
            return `${Math.round(h.currentValue)}/${Math.round(h.effectiveMax)}`;
          } catch {
            return "gone";
          }
        };
        const res = (e) => {
          try {
            return e.getEffect("resistance") ? "guarded" : "OPEN";
          } catch {
            return "?";
          }
        };
        const rows = Object.keys(FIGHTS).map((id) => [id, bossRun(id)]).filter(([, r]) => r);
        if (!rows.length) return log("boss: no boss with moves is fighting");
        return log(rows.map(([id, r]) => `boss ${id}: body ${hp(r.boss)} ${res(r.boss)}; heads ${r.heads.map((h) => (h.dead ? `${h.i}:down` : `${h.i}:${hp(h.e)} ${res(h.e)}`)).join(", ") || "-"}; move ${r.move ? r.move.m.kind + (r.move.dashing ? " (dash)" : " (shown)") : "-"}`).join(" | "));
      }
      case "gear": {
        const p = everyone()[0];
        const inv = p.getComponent("minecraft:inventory").container;
        const out = [];
        for (let i = 0; i < inv.size; i++) {
          const it = inv.getItem(i);
          const d = it?.getComponent("minecraft:durability");
          if (it) out.push(`${it.typeId.replace("minecraft:", "")}${it.nameTag ? `(${it.nameTag})` : ""}${d ? ` ${d.damage}/${d.maxDurability}` : ""}`);
        }
        return log(`gear ${p.name}: ${out.join(", ")}`);
      }
      case "repair":
        world.setDynamicProperty("tpl:repair", undefined);
        return await repairWorld();
      case "reset":
        return await C.resetCampaign(who);
      case "regen":
        for (const id of world.getDynamicPropertyIds()) if (id.startsWith("tpl:g") || id === "tpl:features") world.setDynamicProperty(id, undefined);
        log("regenerating world");
        return await generateWorld();
      default:
        log(`unknown debug command: ${msg}`);
    }
  } catch (e) {
    log(`debug ${msg}: ${e}\n${e?.stack}`);
  }
}

async function selfTest() {
  let pass = 0;
  let fail = 0;
  const ok = (cond, what) => {
    if (cond) pass++;
    else {
      fail++;
      log(`FAIL ${what}`);
    }
  };
  const d = ow();
  const id = (p) => d.getBlock(p)?.typeId;
  // every item the story gives can be made (bad ids and enchantments show up here)
  const specs = [["journal", C.JOURNAL]];
  for (const [slot, s] of C.KIT.armor ?? []) specs.push([`kit ${slot}`, typeof s === "string" ? { id: s } : s]);
  for (const s of C.KIT.items ?? []) specs.push(["kit", s]);
  for (const [k, r] of Object.entries(C.REWARDS)) {
    for (const [, s] of r.armor ?? []) specs.push([`reward ${k}`, typeof s === "string" ? { id: s } : s]);
    for (const s of r.items ?? []) specs.push([`reward ${k}`, s]);
  }
  for (const q of C.SIDE) for (const s of q.reward ?? []) specs.push([`side ${q.id}`, s]);
  for (const [what, spec] of specs) {
    try {
      makeItem(spec);
      pass++;
    } catch (e) {
      ok(false, `item ${spec.id} (${what}): ${e}`);
    }
  }
  // every fixture group has a handler
  const groups = handlerGroups();
  for (const g of new Set(FIXTURES.map((f) => f.group))) ok(groups.includes(g), `fixture group ${g}: HANDLERS.${g} missing in mechanics.js`);
  // walk the map in pieces
  for (let x0 = geo.GEN_X0; x0 < geo.GEN_X1; x0 += 96) {
    const x1 = Math.min(geo.GEN_X1, x0 + 96);
    await loadArea("tpl_test", { x: x0, z: -geo.WALL_Z }, { x: x1 - 1, z: geo.WALL_Z }, 60);
    const inside = (x) => x >= x0 && x < x1;
    for (const [k, b] of Object.entries(BARRIERS)) {
      const [a] = b.boxes[0];
      if (!inside(a.x)) continue;
      const got = b.boxes.some(([p, q]) => {
        for (let x = Math.min(p.x, q.x); x <= Math.max(p.x, q.x); x++)
          for (let y = Math.min(p.y, q.y); y <= Math.max(p.y, q.y); y++)
            for (let z = Math.min(p.z, q.z); z <= Math.max(p.z, q.z); z++) if (id({ x, y, z }) === b.block) return true;
        return false;
      });
      // say what stands there instead (2026-12-09 wordless morozko: "expected closed at start" and nothing else)
      const seen = new Map();
      for (const [p, q] of b.boxes) for (let x = Math.min(p.x, q.x); x <= Math.max(p.x, q.x); x++) for (let y = Math.min(p.y, q.y); y <= Math.max(p.y, q.y); y++) for (let z = Math.min(p.z, q.z); z <= Math.max(p.z, q.z); z++) { const t = id({ x, y, z }) ?? "unloaded"; seen.set(t, (seen.get(t) ?? 0) + 1); }
      const [p0, q0] = b.boxes[0];
      ok(got === b.closed, `barrier ${k}: expected ${b.closed ? "closed" : "open"} at start - its cells ${p0.x} ${p0.y} ${p0.z}..${q0.x} ${q0.y} ${q0.z} hold ${[...seen].map(([t, n]) => `${t.replace("minecraft:", "")} x${n}`).join(", ")}, want ${b.closed ? b.block.replace("minecraft:", "") : b.openBlock ?? "air"}${b.closed ? (Object.values(FIGHTS ?? {}).some((f) => f.arena?.barrier === k) ? " - it is the arena of a fight: an arena's barrier starts open, add { closed: false } to it" : " (a later structure may clear them, or the barrier's y is off the ground: barriers are placed with the quests)") : ""}`);
    }
    for (const m of MARKERS) if (inside(m.x)) ok(id(m) === m.block, `marker ${m.id}: ${id(m)} at ${m.x} ${m.y} ${m.z} (want ${m.block})`);
    // a block that hangs on another (frame, button, lever, torch, ladder...) is not placed at all without its support: say so
    // (2026-12-09 wordless koschei: "minecraft:air at 51 -58 -24 (want minecraft:glow_frame)" and nothing about why)
    const HANGS = /frame|button|lever|torch|ladder|vine|sign|banner|tripwire_hook|lantern|bell|pointed_dripstone|amethyst_cluster|bud/;
    // name the block it hangs on (2026-12-09 koschei rerun: a button with facing_direction 0 - under the block above - was
    // moved onto a platform by a structures agent who read "put a full block under it"; it still hung from the air above)
    const hangHint = (f) => {
      const fd = f.states?.facing_direction;
      if (!/frame|_button/.test(f.block) || fd === undefined) return ` - ${f.block} hangs on a neighbouring block and is not placed without one: put a full solid block where it attaches (its facing/attachment state says which side)`;
      const [dx, dy, dz] = [[0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0]][fd] ?? [0, 1, 0];
      const name = ["under the block above it", "on the block below it", "on the block south of it (z+1)", "on the block north of it (z-1)", "on the block east of it (x+1)", "on the block west of it (x-1)"][fd];
      return ` - with facing_direction ${fd} it hangs ${name}, at ${f.x + dx} ${f.y + dy} ${f.z + dz}, and there is ${id({ x: f.x + dx, y: f.y + dy, z: f.z + dz })}. ${fd === 0 ? "To stand on the ground give it states { facing_direction: 1 }" : "Put a full block there or change facing_direction"} (in quests.js)`;
    };
    for (const f of FIXTURES) if (inside(f.x)) ok(id(f) === f.block, `fixture ${f.id}: ${id(f)} at ${f.x} ${f.y} ${f.z} (want ${f.block})${id(f) === "minecraft:air" && HANGS.test(f.block) ? hangHint(f) : ""}`);
    // a target is hit by arrows: nothing may stand on it (2026-12-07 terem: a fence post was built over a target on lower ground,
    // every arrow stuck in the fence; play.sh arrow drops its arrow from 28 blocks straight above the target)
    for (const f of FIXTURES) {
      if (!inside(f.x) || f.block !== "minecraft:target") continue;
      let over = null; const fy = Math.floor(f.y);
      // only the block right on it: play.sh arrow drops its arrow from under the lowest block above, and players shoot from the
      // side (the line of sight check above); a tree's crown 9 blocks up is fine (2026-12-09 wordless koschei 3: it failed step 0)
      { const t = id({ x: f.x, y: fy + 1, z: f.z }); if (t && !/^minecraft:(air|light_block\w*|structure_void)$/.test(t)) over = [fy + 1, t]; }
      ok(!over, `fixture ${f.id}: target at ${f.x} ${fy} ${f.z} is covered - ${over?.[1]} lies right on it at y ${over?.[0]} (no arrow reaches it from above; leave the block over a target open)`);
    }
    // a target must be SEEN from where its shooter stands (2026-12-08 bremen: the target stood 9 blocks behind two walls,
    // level with their tops - from the plate and the cat it was invisible, the player never found it). Shooter spots: the
    // other fixtures of its group (the plate "stand here, then shoot"), else the `at` of the step whose reward is the group.
    // Eye at the spot's ground + 1.6; the line to the target's centre may pass air, water, plants, plates, glass panes.
    const passable = (t) => !t || t === "minecraft:air" || /water|glass|pane|plate|carpet|grass|fern|flower|leaf_litter|torch|button|lever|rail|vine|sapling|bush|snow_layer|banner|sign|bars|fence_gate|ladder|tripwire/.test(t);
    const sees = (from, f) => {
      const to = { x: f.x + 0.5, y: Math.floor(f.y) + 0.5, z: f.z + 0.5 };
      const d = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z), n = Math.ceil(d * 4);
      for (let i = 1; i < n; i++) {
        const q = { x: Math.floor(from.x + ((to.x - from.x) * i) / n), y: Math.floor(from.y + ((to.y - from.y) * i) / n), z: Math.floor(from.z + ((to.z - from.z) * i) / n) };
        if (q.x === f.x && q.y === Math.floor(f.y) && q.z === f.z) break;
        const t = id(q);
        if (!passable(t)) return [false, `${t} at ${q.x} ${q.y} ${q.z}`];
      }
      return [true, ""];
    };
    for (const f of FIXTURES) {
      if (!inside(f.x) || f.block !== "minecraft:target") continue;
      const spots = FIXTURES.filter((g) => g.group === f.group && g.block !== "minecraft:target" && inside(g.x)).map((g) => ({ x: g.x + 0.5, y: Math.floor(g.y) + 1.6, z: g.z + 0.5, what: `fixture ${g.id}` }));
      if (!spots.length)
        for (const ch of CHAPTERS ?? []) for (const st of ch.steps ?? []) if (st.reward === f.group && Array.isArray(st.at) && inside(st.at[0]))
          spots.push({ x: st.at[0] + 0.5, y: geo.ground(st.at[0], st.at[1]) + 1.6, z: st.at[1] + 0.5, what: `step at ${st.at[0]} ${st.at[1]}` });
      if (!spots.length) continue;
      const seen = spots.map((sp) => [sp, ...sees(sp, f)]);
      ok(seen.some(([, v]) => v), `fixture ${f.id}: target at ${f.x} ${Math.floor(f.y)} ${f.z} is not visible from where its shooter stands - ${seen.map(([sp, , why]) => `from ${sp.what}: blocked by ${why}`).join("; ")} (raise it above the walls or move it in front of them: the player must see it)`);
    }
    const standable = (pos, what) => {
      const below = id({ x: Math.floor(pos.x), y: pos.y - 1, z: Math.floor(pos.z) });
      const at = id({ x: Math.floor(pos.x), y: pos.y, z: Math.floor(pos.z) });
      const head = id({ x: Math.floor(pos.x), y: pos.y + 1, z: Math.floor(pos.z) });
      const free = (t) => t === "minecraft:air" || /grass|fern|snow_layer|flower|carpet|deadbush/.test(t ?? "");
      ok(below !== "minecraft:air" && !/water|lava/.test(below ?? "") && free(at) && free(head), `${what}: stands on ${below}, in ${at}/${head}`);
    };
    for (const c of CAMPS) if (inside(c.pos.x)) standable(c.pos, `camp ${c.name} spawn`);
    // an NPC of type "npc" may stand under water (it stays on the floor; a villager or an animal floats up - 2026-12-09)
    for (const [k, n] of Object.entries(NPCS)) if (inside(n.pos.x)) {
      const fl = { x: Math.floor(n.pos.x), y: n.pos.y, z: Math.floor(n.pos.z) };
      const under = String(n.type ?? "npc").replace("minecraft:", "") === "npc" && /water/.test(id(fl) ?? "") && /water/.test(id({ ...fl, y: fl.y + 1 }) ?? "");
      if (under) { const below = id({ ...fl, y: fl.y - 1 }); ok(below && !/air|water|lava/.test(below), `npc ${k} spot: under water on ${below} - it needs a solid floor`); }
      else standable(n.pos, `npc ${k} spot`);
    }
    // a boss of each kind can be spawned
    for (const [fid, f] of Object.entries(FIGHTS)) {
      if (!f.boss || !inside(f.boss.at[0])) continue;
      const r = spawnMob(f.boss, { x: f.boss.at[0] + 0.5, y: geo.ground(f.boss.at[0], f.boss.at[1]), z: f.boss.at[1] + 0.5 });
      await sleep(5);
      const h = r.mob?.getComponent("minecraft:health");
      ok(!!r.mob && h && h.effectiveMax > 20, `boss ${fid}: hp ${h?.effectiveMax}`);
      r.mob?.remove();
      r.horse?.remove();
    }
    await unloadArea("tpl_test");
  }
  ok(typeof world.getDynamicProperty("tpl:features") === "string", "tree feature list saved");
  log(`selftest: ${pass} passed, ${fail} failed`);
}

const KEYS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+=?@^~<>[]{}()/|!;:";
async function mapDump(x0, x1) {
  const dict = new Map();
  const ch = (t) => {
    if (!dict.has(t)) dict.set(t, KEYS[dict.size] ?? "?");
    return dict.get(t);
  };
  for (let a = x0; a < x1; a += 48) {
    const b = Math.min(x1, a + 48);
    await loadArea("tpl_map", { x: a, z: -geo.WALL_Z }, { x: b - 1, z: geo.WALL_Z }, 60);
    for (let x = a; x < b; x++) {
      let row = "";
      for (let z = -geo.WALL_Z; z <= geo.WALL_Z; z++) {
        const t = ow().getTopmostBlock({ x, z });
        row += ch(t ? t.typeId.replace("minecraft:", "") : "none");
      }
      log(`MAP ${x} ${row}`);
    }
    await unloadArea("tpl_map");
  }
  log(`MAPKEY ${[...dict.entries()].map(([t, c]) => `${c}=${t}`).join(" ")}`);
}
