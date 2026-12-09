// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Entry point: builds the world once, then wires the game events to the campaign and mechanics.
import "./repairs.js"; // first: the bench's repairs of story positions (fixes.js) before any module reads them
import { world, system } from "@minecraft/server";
import { log, mcId } from "./util.js";
import { generateWorld, repairWorld } from "./gen.js";
import * as C from "./campaign.js";
import { openNpc, openJournal } from "./menus.js";
import { runDebug } from "./debug.js";
import { initMechanics } from "./hooks.js";

let ready = false;
world.afterEvents.worldLoad.subscribe(() => {
  start().catch((e) => log(`start failed: ${e}\n${e?.stack}`));
});
async function start() {
  log("starting");
  await generateWorld(); // returns at once if the world is already built
  await repairWorld(); // versioned one-time fixes (structures.js REPAIRS)
  C.init(); // load the state, set game rules, start the loops
  initMechanics(); // mechanics.js: HANDLERS, TICKS, init()
  ready = true;
  log("ready");
}

// ── Talking to NPCs (interact, hit, or the NPC's own dialogue button) ───────
const npcIdOf = (e) => {
  try {
    return e?.getTags().find((t) => t.startsWith("tpl_npc_"))?.slice(8);
  } catch {
    return undefined;
  }
};
world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
  if (!ev.target.hasTag("tpl_npc")) return;
  ev.cancel = true;
  const { player } = ev;
  const id = npcIdOf(ev.target);
  if (ready) system.run(() => openNpc(player, id));
});
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity, hitEntity }) => {
  if (!ready || damagingEntity?.typeId !== "minecraft:player" || !hitEntity?.isValid || !hitEntity.hasTag("tpl_npc")) return;
  const id = npcIdOf(hitEntity);
  openNpc(damagingEntity, id);
  system.runTimeout(() => C.homeNpc(id), 2); // a mob character flies ~7 blocks from a hit
});

system.afterEvents.scriptEventReceive.subscribe((ev) => {
  if (ev.id === "tpl:dbg") return runDebug(ev.message.trim(), ev.initiator ?? ev.sourceEntity);
  if (ev.id !== "tpl:npc" || !ready) return;
  // from an NPC's dialogue button: initiator = the player, sourceEntity = the NPC ("?" message);
  // from the console: execute as <player> run scriptevent tpl:npc <npc id>
  const p = ev.initiator ?? ev.sourceEntity;
  const msg = ev.message.trim();
  const id = msg && msg !== "?" ? msg : npcIdOf(ev.sourceEntity);
  if (p?.typeId === "minecraft:player" && id) openNpc(p, id);
});

// ── Items: the journal ──────────────────────────────────────────────────────
world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
  if (!ready || source?.typeId !== "minecraft:player") return;
  if (itemStack?.typeId === mcId(C.JOURNAL.id)) openJournal(source);
});

world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (!ready) return;
  let typeId;
  let loc;
  try {
    typeId = deadEntity.typeId;
    loc = deadEntity.location;
  } catch {
    return;
  }
  if (damageSource.damagingEntity?.typeId === "minecraft:player") C.onKill(typeId, loc);
});

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (!player.isValid) return;
    if (ready) C.onJoin(player);
    else player.sendMessage("§eМир ещё строится. Подождите пару минут — вас перенесёт в лагерь.");
  }, 30);
});
