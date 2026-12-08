// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Connects mechanics.js to the game:
//   a button push, pressure plate, target hit or lever on a FIXTURES block calls
//   HANDLERS[fixture.group](block, player, fixture); TICKS run once per second; init() runs once.
//   A watched vanilla block (WATCH below: vault, sculk sensor, decorated pot, chiseled bookshelf, bell, copper bulb)
//   calls its handler when a player sets it off - these have no block event, so their state is read every 2 ticks.
// `dbg press <fixture id>` calls the same handler with the real block (pressFixture below); a lever
// is flipped first, like a player's pull.
import { world, system } from "@minecraft/server";
import * as MECH from "./mechanics.js";
import { FIXTURES } from "./gen.js";
import { isResetting } from "./campaign.js";
import { log, ow, everyone } from "./util.js";

const HANDLERS = MECH.HANDLERS ?? {};
const TICKS = MECH.TICKS ?? [];
const fixAt = new Map(FIXTURES.map((f) => [`${f.x},${f.y},${f.z}`, f]));

function onBlockEvent(block, player, fx) {
  if (isResetting()) return;
  const l = block?.location;
  const f = fx ?? (l && fixAt.get(`${l.x},${l.y},${l.z}`));
  if (!f || !HANDLERS[f.group]) return;
  try {
    HANDLERS[f.group](block, player, f);
  } catch (e) {
    log(`mechanic ${f.group}: ${e}\n${e?.stack}`);
  }
}

// vanilla blocks an Adventure player can use (tested with simulated players: tools/worldkit/nativetest): when the
// block's state turns "fired", the handler runs once, with the nearest player
const st = (b, k) => { try { return b.permutation.getState(k); } catch { return undefined; } };
export const WATCH = {
  "minecraft:vault": (b) => st(b, "vault_state") === "ejecting",                 // a trial key went in, loot comes out
  "minecraft:sculk_sensor": (b) => st(b, "sculk_sensor_phase") === 1,           // a vibration: walking, not sneaking
  "minecraft:calibrated_sculk_sensor": (b) => st(b, "sculk_sensor_phase") === 1,
  "minecraft:decorated_pot": (b) => b.typeId !== "minecraft:decorated_pot",      // broken (by an arrow: hands can't in Adventure)
  "minecraft:chiseled_bookshelf": (b) => `books:${st(b, "books_stored")}`,       // any change: a book put in or taken out
  "minecraft:bell": (b) => st(b, "toggle_bit") === true,                         // rung
};
for (const c of ["", "exposed_", "weathered_", "oxidized_", "waxed_", "waxed_exposed_", "waxed_weathered_", "waxed_oxidized_"])
  WATCH[`minecraft:${c}copper_bulb`] = (b) => `lit:${st(b, "lit")}`;          // toggled (it stays lit without power)
const watched = FIXTURES.filter((f) => WATCH[f.block]);
const lastSeen = new Map();
function watchTick() {
  for (const f of watched) {
    let b;
    try { b = ow().getBlock(f); } catch { continue; }
    if (!b) continue;                                                            // chunk not loaded: no players there
    const now = WATCH[f.block](b);
    const was = lastSeen.get(f.id);
    lastSeen.set(f.id, now);
    if (was === undefined || now === was || now === false) continue;            // first look, no change, or back to idle
    const player = everyone().sort((a, c) => d2(a.location, f) - d2(c.location, f))[0];
    if (player) onBlockEvent(b, player, f);
  }
}
const d2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;

/** Like a player pressing it: the real block must be there, then the real handler runs. */
export function pressFixture(id, player = everyone()[0]) {
  const f = FIXTURES.find((x) => x.id === id);
  if (!f) return `press: no fixture "${id}" (ids: ${FIXTURES.map((x) => x.id).join(" ")})`;
  const b = ow().getBlock(f);
  if (!b) return `press ${f.id}: FAIL chunk not loaded - tp the bot next to it first`;
  if (b.typeId !== f.block) return `press ${f.id}: FAIL found ${b.typeId} at ${f.x} ${f.y} ${f.z}, want ${f.block}`;
  if (!HANDLERS[f.group]) return `press ${f.id}: FAIL no HANDLERS.${f.group} in mechanics.js`;
  let what = "";
  if (WATCH[f.block]) what = " (a watched block: the handler runs as if a player set it off)";
  if (b.typeId === "minecraft:lever") {
    // a player's pull flips the lever first; the handler then sees the new state
    const on = !b.permutation.getState("open_bit");
    b.setPermutation(b.permutation.withState("open_bit", on));
    what = ` (lever pulled ${on ? "on" : "off"})`;
  }
  HANDLERS[f.group](b, player, f);
  return `press ${f.id}${what}: handled by HANDLERS.${f.group}`;
}
export const handlerGroups = () => Object.keys(HANDLERS).filter((g) => typeof HANDLERS[g] === "function");

export function initMechanics() {
  world.afterEvents.buttonPush.subscribe((e) => onBlockEvent(e.block, e.source));
  world.afterEvents.pressurePlatePush.subscribe((e) => onBlockEvent(e.block, e.source));
  world.afterEvents.targetBlockHit.subscribe((e) => onBlockEvent(e.block, e.source));
  world.afterEvents.leverAction.subscribe((e) => onBlockEvent(e.block, e.player));
  if (watched.length) system.runInterval(() => { if (!isResetting()) watchTick(); }, 2);
  // campaign.js turns projectilesCanBreakBlocks off (arrows must not break the world), so an arrow breaks a FIXTURES pot
  // here (with its sound, particles and sherds); the watch then calls the handler. Pots that are not fixtures stay whole.
  if (watched.some((f) => f.block === "minecraft:decorated_pot"))
    world.afterEvents.projectileHitBlock.subscribe((e) => {
      const b = e.getBlockHit()?.block, l = b?.location;
      const f = l && fixAt.get(`${l.x},${l.y},${l.z}`);
      if (f?.block === "minecraft:decorated_pot" && b.typeId === f.block && !isResetting())
        try { ow().runCommand(`setblock ${l.x} ${l.y} ${l.z} air destroy`); } catch {}
    });
  system.runInterval(() => {
    if (isResetting()) return;
    for (const fn of TICKS) {
      try {
        fn();
      } catch (e) {
        log(`mechanic ${fn.name}: ${e}\n${e?.stack}`);
      }
    }
  }, 20);
  if (typeof MECH.init === "function") {
    try {
      MECH.init();
    } catch (e) {
      log(`mechanics init: ${e}\n${e?.stack}`);
    }
  }
}
