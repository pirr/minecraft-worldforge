// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Connects mechanics.js to the game:
//   a button push, pressure plate, target hit or lever on a FIXTURES block calls
//   HANDLERS[fixture.group](block, player, fixture); TICKS run once per second; init() runs once.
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

function onBlockEvent(block, player) {
  if (isResetting()) return;
  const l = block?.location;
  const f = l && fixAt.get(`${l.x},${l.y},${l.z}`);
  if (!f || !HANDLERS[f.group]) return;
  try {
    HANDLERS[f.group](block, player, f);
  } catch (e) {
    log(`mechanic ${f.group}: ${e}\n${e?.stack}`);
  }
}

/** Like a player pressing it: the real block must be there, then the real handler runs. */
export function pressFixture(id, player = everyone()[0]) {
  const f = FIXTURES.find((x) => x.id === id);
  if (!f) return `press: no fixture "${id}" (ids: ${FIXTURES.map((x) => x.id).join(" ")})`;
  const b = ow().getBlock(f);
  if (!b) return `press ${f.id}: FAIL chunk not loaded - tp the bot next to it first`;
  if (b.typeId !== f.block) return `press ${f.id}: FAIL found ${b.typeId} at ${f.x} ${f.y} ${f.z}, want ${f.block}`;
  if (!HANDLERS[f.group]) return `press ${f.id}: FAIL no HANDLERS.${f.group} in mechanics.js`;
  let what = "";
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
