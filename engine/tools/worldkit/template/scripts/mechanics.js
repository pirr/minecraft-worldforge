// CONTENT: your quest mechanics (docs/worldbuilding/03-mechanics.md). Everything below is a SAMPLE.
// A mechanic ends by calling setFlag("<id>"): a story step { type: "flag", flag: "<id>" } completes,
// a barrier with openFlag "<id>" opens, a side quest { type: "flag", flag: "<id>" } completes.
//
//   HANDLERS[group](block, player, fixture)  a player pushed / stepped on / hit / pulled a FIXTURES
//                                            block of that group (structures.js); `dbg press <id>`
//                                            runs the same handler
//   TICKS                                    functions run once per second (zones, timers, plates
//                                            checked by where players stand)
//   init()                                   runs once at start (subscribe to other events here)
// Recipes with code: node tools/worldkit/lookup.mjs recipe M2 (list: recipe list).
// Progress lives in mem() (it empties after a reset); show counters with setFlagProgress(flag, "2/3")
// (never write the action bar yourself). Tag every entity you spawn with `${PFX}_tmp`, so a reset
// removes it.
import { setFlag, hasFlag, setFlagProgress, step, mem } from "./campaign.js";
import { FIXTURES } from "./structures.js";
import { everyone, sound, title, tellAll, ow } from "./util.js";

export const HANDLERS = {};
export const TICKS = [];

// ── Sample 1: ring three bells (buttons), any order ─────────────────────────
HANDLERS.bells = (block, player, f) => {
  if (hasFlag("bells") || step()?.flag !== "bells") return; // only while the step is active
  const rung = mem().bells || (mem().bells = new Set());
  if (rung.has(f.id)) return;
  rung.add(f.id);
  const total = FIXTURES.filter((x) => x.group === "bells").length;
  setFlagProgress("bells", `${rung.size}/${total}`);
  for (const p of everyone()) sound(p, "note.bell", 0.8 + 0.2 * rung.size);
  try {
    ow().spawnParticle("minecraft:note_particle", { x: f.x + 0.5, y: f.y + 1, z: f.z + 0.5 });
  } catch {}
  if (rung.size === total) setFlag("bells");
};

// ── Sample 2: two plates held at the same time (co-op, solo fallback) ───────
// Checked by where players stand (more reliable than plate events); with one player, one plate
// is enough. Held for 2 seconds in a row.
const onPlate = (pl) => everyone().some((p) => Math.floor(p.location.x) === pl.x && Math.floor(p.location.z) === pl.z && Math.abs(p.location.y - pl.y) < 1.5);
function stonesTick() {
  if (hasFlag("stones") || step()?.flag !== "stones") return;
  const plates = FIXTURES.filter((f) => f.group === "stones");
  const need = Math.min(plates.length, everyone().length);
  const held = plates.filter(onPlate).length;
  setFlagProgress("stones", `${held}/${need}`);
  const m = mem();
  m.stonesHeld = held >= need ? (m.stonesHeld ?? 0) + 1 : 0;
  if (held > 0 && held < need && !m.stonesHint) {
    m.stonesHint = true;
    tellAll("§7Один камень дрожит... Нужен кто-то на втором камне!");
  }
  if (m.stonesHeld >= 2) {
    for (const p of everyone()) title(p, "§aКамни запели!", "§7Путь в рощу открыт", 60);
    setFlag("stones");
  }
}
TICKS.push(stonesTick);
// the plates' own events are not needed: the tick looks at where players stand
HANDLERS.stones = () => {};

// export function init() {}
