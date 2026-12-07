// ENGINE (never edit in a world): M27 "switch path" - a walker crosses a field only on stones that
// a guide switches with levers (03-mechanics.md M27). The look is the world's: black stones over a
// featherbed, hummocks in a swamp, ice floes on a river.
//
// structures.js:  ...switchStones("bed", STONES)     BARRIERS bed0, bed1, ... (one per group, gone at start)
//                 levers as FIXTURES of one group, in group order (lever k switches group k)
// mechanics.js:   const bed = switchPath({ flag: "bed", id: "bed", stones: STONES, levers: "bedLevers", start, field });
//                 TICKS.push(bed.tick); HANDLERS.bedLevers = bed.tick;
//
// Rules: lever k up = stones of group k up. More than maxOn levers up and the field "sighs": every
// stone falls until a lever goes down. Whoever stands in the field lower than the stones' top fell:
// back to start. Reaching the last stone sets the flag and raises every stone for the rest.
// Solo (one player): the levers do nothing, the stones rise in a rhythm (groups k and k+1 up,
// `period` ticks each), so one player times the steps.
import { system } from "@minecraft/server";
import { setFlag, hasFlag, setFlagProgress, step, mem } from "./campaign.js";
import { FIXTURES, BARRIERS, setBarrier } from "./gen.js";
import { everyone, title, sound, ow, tellAll } from "./util.js";

export function switchPath(c) {
  const { flag, id, stones, levers, start, field } = c;
  const maxOn = c.maxOn ?? BARRIERS[`${id}0`]?.switchPath?.maxOn ?? 2, period = c.period ?? 60;
  const groups = Math.max(...stones.map((s) => s[3])) + 1;
  const say = {
    fall: ["§cСорвался!", "§7Назад, к началу"],
    tooMany: `§7Больше ${maxOn} рычагов разом нельзя - всё рушится! Опусти лишний.`,
    done: ["§aПройдено!", ""],
    solo: "§7Ты один: камни поднимаются сами, по очереди. Шагай в такт!",
    ...c.say,
  };
  const top = (s) => s[1] + 1; // standing level on a stone
  const onStone = (p, s) => Math.floor(p.location.x) === s[0] && Math.floor(p.location.z) === s[2] && Math.abs(p.location.y - top(s)) < 0.6;
  const inField = (p) => {
    const l = p.location;
    return l.x >= field.x0 && l.x < field.x1 + 1 && l.z >= field.z0 && l.z < field.z1 + 1 && l.y < top(stones[0]) - 0.6 && l.y > top(stones[0]) - 5;
  };
  const leverUp = (f) => {
    try {
      return ow().getBlock(f)?.permutation.getState("open_bit") === true;
    } catch {
      return false;
    }
  };
  const apply = (m, want) => {
    for (let g = 0; g < groups; g++) {
      if (m.cur[g] === want[g]) continue;
      if (!setBarrier(`${id}${g}`, want[g])) continue; // chunk not loaded: try again next tick
      m.cur[g] = want[g];
      if (want[g])
        for (const s of stones.filter((s) => s[3] === g))
          try {
            ow().spawnParticle("minecraft:basic_smoke_particle", { x: s[0] + 0.5, y: top(s) + 0.2, z: s[2] + 0.5 });
          } catch {}
    }
  };
  function tick() {
    if (hasFlag(flag) || step()?.flag !== flag) return;
    const m = mem()[`sp_${id}`] || (mem()[`sp_${id}`] = { cur: [], best: -1 });
    const ps = everyone();
    const solo = ps.length === 1;
    let want;
    if (solo) {
      if (!m.soloSaid) {
        m.soloSaid = true;
        tellAll(say.solo);
      }
      const k = Math.floor(system.currentTick / period) % groups;
      want = [...Array(groups)].map((_, g) => g === k || g === (k + 1) % groups);
    } else {
      const ls = FIXTURES.filter((f) => f.group === levers);
      const up = ls.map(leverUp);
      const n = up.filter(Boolean).length;
      if (n > maxOn) {
        want = up.map(() => false);
        if (!m.toldMany) {
          m.toldMany = true;
          tellAll(say.tooMany);
          for (const p of ps) sound(p, "random.anvil_land", 0.6);
        }
      } else {
        m.toldMany = false;
        want = [...Array(groups)].map((_, g) => !!up[g]);
      }
    }
    apply(m, want);
    for (const p of ps) {
      const i = stones.findIndex((s) => onStone(p, s));
      if (i >= 0) m.best = Math.max(m.best, i);
      if (i === stones.length - 1) {
        apply(m, [...Array(groups)].map(() => true));
        for (const q of ps) title(q, say.done[0], say.done[1], 60);
        setFlag(flag);
        return;
      }
      if (inField(p)) {
        p.teleport({ x: start.x + 0.5, y: start.y, z: start.z + 0.5 });
        try {
          p.addEffect("blindness", 30, { showParticles: false });
        } catch {}
        title(p, say.fall[0], say.fall[1], 40);
        sound(p, "mob.phantom.swoop", 0.7);
      }
    }
    setFlagProgress(flag, `${Math.max(0, m.best + 1)}/${stones.length}${solo ? " §7(в такт)" : ""}`);
  }
  return { tick };
}
