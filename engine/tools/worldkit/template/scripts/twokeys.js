// ENGINE (never edit in a world): M2 "two keys at once" - two or three pressure plates or levers 6-30
// blocks apart must be worked together (03-mechanics.md M2). The kit does the whole mechanic: progress,
// the solo way, sounds, the flag.
//
// structures.js / quests.js:  FIXTURES: [...keyFixtures("vault", [[210, 30], [236, 30]], "plate")]   // ids vault0, vault1
// mechanics.js or step_<id>.js:
//   const vault = twoKeys({ flag: "vault", group: "vault", kind: "plate" });            // kind "lever": add windowSec
//   TICKS.push(vault.tick); HANDLERS.vault = vault.press;   (a step module also: export const done = vault.done)
//
// Rules: plates - every plate held at the same moment (players standing on the plate blocks are counted:
// more reliable than plate events). Levers - every lever pulled within windowSec of the first pull; when the
// window runs out the levers drop back and the players try again. Solo (one player): plates - one plate is
// enough; levers - one player runs between them (the plan makes windowSec 1.5 x the walk). The players
// count (everyone().length) decides at every check: a second player joining makes it a two-player puzzle.
import { system } from "@minecraft/server";
import { setFlag, hasFlag, setFlagProgress, step, mem } from "./campaign.js";
import { FIXTURES } from "./gen.js";
import { everyone, sound, ow, tellAll } from "./util.js";

export function twoKeys(c) {
  const { flag, group } = c;
  const kind = c.kind ?? "plate", window = Math.round((c.windowSec ?? 8) * 20);
  const say = {
    soloPlate: "§7Ты один - хватит одной плиты. Встань на неё!",
    soloLever: `§7Ты один - успей дёрнуть все рычаги за ${Math.round(window / 20)} с.`,
    late: "§cНе успели - рычаги опустились. Ещё раз, вместе!",
    pulled: (n, need) => `§eРычаг! §f${n}/${need}`,
    ...c.say,
  };
  const keys = () => FIXTURES.filter((f) => f.group === group);
  const active = () => !hasFlag(flag) && step()?.flag === flag;
  const st = () => mem()[`tk_${flag}`] || (mem()[`tk_${flag}`] = { pulls: {}, first: 0, soloSaid: false });
  const on = (f) => everyone().some((p) => Math.floor(p.location.x) === f.x && Math.floor(p.location.z) === f.z && Math.abs(p.location.y - f.y) < 1.5);
  const leverDown = (f) => {
    try {
      const b = ow().getBlock(f);
      if (b?.permutation.getState("open_bit")) b.setPermutation(b.permutation.withState("open_bit", false));
    } catch {}
  };
  const pass = () => {
    setFlag(flag);
    for (const p of everyone()) sound(p, "random.levelup");
  };
  function tick() {
    if (!active()) return;
    const ks = keys(), m = st();
    if (!ks.length) return;
    const solo = everyone().length === 1;
    if (solo && !m.soloSaid) {
      m.soloSaid = true;
      tellAll(kind === "lever" ? say.soloLever : say.soloPlate);
    }
    if (kind === "plate") {
      const need = Math.min(ks.length, Math.max(1, everyone().length));
      const held = ks.filter(on).length;
      setFlagProgress(flag, `${held}/${need}`);
      if (held >= need) pass();
      return;
    }
    // levers: the window runs from the first pull
    const n = Object.keys(m.pulls).length;
    if (n && system.currentTick - m.first > window) {
      m.pulls = {};
      m.first = 0;
      for (const f of ks) leverDown(f);
      tellAll(say.late);
      for (const p of everyone()) sound(p, "random.anvil_land", 0.6);
    }
    setFlagProgress(flag, `${Object.keys(m.pulls).length}/${ks.length}`);
  }
  /** HANDLERS[group]: a plate pressed checks at once; a lever pulled counts (the call is the pull). */
  function press(block, player, f) {
    if (!active()) return;
    if (kind === "plate") return tick();
    const ks = keys(), m = st();
    if (!f || m.pulls[f.id]) return;
    // a lever pulled back down is not a pull (the block is the lever after the click)
    try {
      if (block?.permutation?.getState("open_bit") === false) return;
    } catch {}
    if (!Object.keys(m.pulls).length) m.first = system.currentTick;
    m.pulls[f.id] = true;
    const n = Object.keys(m.pulls).length;
    for (const p of everyone()) sound(p, "random.click");
    if (n >= ks.length) return pass();
    tellAll(say.pulled(n, ks.length));
  }
  return { tick, press, done: () => hasFlag(flag) };
}
