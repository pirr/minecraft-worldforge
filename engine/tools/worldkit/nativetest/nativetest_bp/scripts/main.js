// Vanilla mechanics tried by a simulated player in Adventure mode (the mode of every worldforge world).
// scriptevent nt:run <name|all> - each test prints "NT <name>: ..." lines, the run ends with "NT DONE".
// A test builds its own corner of the flat world (ground y -61, players stand at -60), 24 blocks apart.
import { system, world, GameMode, ItemStack, Direction, BlockPermutation } from "@minecraft/server";
import * as gt from "@minecraft/server-gametest";

const dim = () => world.getDimension("overworld");
const sleep = (t) => new Promise((r) => system.runTimeout(r, t));
const say = (name, ...a) => console.warn(`NT ${name}:`, ...a);
const cmd = (c) => { try { return dim().runCommand(c); } catch (e) { return { error: String(e) }; } };
const block = (x, y, z) => dim().getBlock({ x, y, z });
const state = (x, y, z, s) => { try { return block(x, y, z)?.permutation.getState(s); } catch { return undefined; } };
const items = (x, y, z, r = 4) => dim().getEntities({ location: { x, y, z }, maxDistance: r, type: "minecraft:item" })
  .map((e) => { const s = e.getComponent("item")?.itemStack; return s ? `${s.typeId.replace("minecraft:", "")}x${s.amount}` : "?"; });
const held = (p) => p.getComponent("inventory").container.getItem(p.selectedSlotIndex);
const heldId = (p) => held(p)?.typeId?.replace("minecraft:", "") ?? "nothing";

let slot = 0;
async function corner() {  // a cleared 15x15 corner, returns its centre
  const x = 24 * slot++, z = 0;
  cmd(`fill ${x - 7} -60 ${z - 7} ${x + 7} -50 ${z + 7} air`);
  cmd(`fill ${x - 7} -61 ${z - 7} ${x + 7} -61 ${z + 7} grass_block`);
  cmd(`kill @e[type=item,x=${x},y=-60,z=${z},r=12]`);
  await sleep(2);
  return { x, z };
}
let MODE = GameMode.Adventure;  // "<test>@creative" runs a test as a Creative player: is it Adventure or the simulation that blocks it?
async function sim(x, z, name, mode = MODE) {
  const p = gt.spawnSimulatedPlayer({ dimension: dim(), x: x + 0.5, y: -60, z: z + 0.5 }, name, mode);
  await sleep(10);
  return p;
}
const bye = (p) => { try { p.disconnect(); } catch {} };

const T = {};

// story characters as vanilla mobs (2026-12-08: every NPC was the same minecraft:npc): each candidate is spawned the way
// campaign.js makes an NPC (resistance 255 = no damage, slowness 255 = stays put); a simulated player hits it, then
// interacts with it. Reported: did the hit and the interact reach scripts, did it move, did it fight back (player hurt).
const NPC_TYPES = ["npc", "villager_v2", "wandering_trader", "cat", "fox", "wolf", "parrot", "chicken", "cow", "pig", "sheep", "rabbit",
  "donkey", "horse", "goat", "llama", "panda", "polar_bear", "frog", "turtle", "axolotl", "allay", "iron_golem", "snow_golem",
  "armadillo", "camel", "bee", "ocelot", "mooshroom", "sniffer"];
const npcSeen = { hit: new Set(), use: new Set() };
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity, hitEntity }) => { if (damagingEntity?.typeId === "minecraft:player" && hitEntity?.hasTag?.("nt_npc")) npcSeen.hit.add(hitEntity.id); });
world.beforeEvents.playerInteractWithEntity.subscribe((ev) => { if (ev.target?.hasTag?.("nt_npc")) { npcSeen.use.add(ev.target.id); ev.cancel = true; } });
// a world's mob character (NT_PACK=<world _bp> start; scriptevent nt:run worldnpc): a simulated player walks up to
// x,z of NT_AT (default the bremen cat), sees which characters spawned, hits the nearest twice - is it back on its spot?
T.worldnpc = async () => {
  const [ax, az] = (globalThis.NT_AT ?? [97, 4]);
  const p = gt.spawnSimulatedPlayer({ dimension: dim(), x: ax + 3.5, y: 0, z: az + 0.5 }, "SimTalk", GameMode.Adventure);
  await sleep(20);
  p.teleport({ x: ax + 3.5, y: dim().getTopmostBlock({ x: ax + 3, z: az })?.location.y + 1 ?? 0, z: az + 0.5 });
  await sleep(100);
  const npcs = dim().getEntities({ location: p.location, maxDistance: 40 }).filter((e) => e.getTags().some((t) => /_npc_/.test(t)));
  say("worldnpc", `characters near: ${npcs.map((e) => `${e.nameTag.replace(/§./g, "")}=${e.typeId.replace("minecraft:", "")}`).join(", ") || "none"}`);
  const e = npcs.sort((a, b) => Math.hypot(a.location.x - p.location.x, a.location.z - p.location.z) - Math.hypot(b.location.x - p.location.x, b.location.z - p.location.z))[0];
  if (!e) return bye(p);
  const at = { ...e.location }, h0 = p.getComponent("health").currentValue;
  p.teleport({ x: at.x + 1.5, y: at.y, z: at.z + 0.5 }); await sleep(10);
  p.lookAtEntity(e);
  p.attackEntity(e); await sleep(1);
  const flew = Math.hypot(e.location.x - at.x, e.location.z - at.z).toFixed(1);
  await sleep(10); p.attackEntity(e); await sleep(40);
  say("worldnpc", `hit ${e.nameTag.replace(/§./g, "")}: right after ${flew} blocks off, 2 s later ${Math.hypot(e.location.x - at.x, e.location.z - at.z).toFixed(1)} off, its hp ${e.getComponent("health")?.currentValue}, player hp ${h0} -> ${p.getComponent("health").currentValue}`);
  bye(p);
};
for (const t of NPC_TYPES) T["npcmob_" + t] = async () => {
  const { x, z } = await corner();
  const e = dim().spawnEntity("minecraft:" + t, { x: x + 2.5, y: -60, z: z + 0.5 }, { initialPersistence: true });
  e.addTag("nt_npc"); e.nameTag = "Герой";
  for (const [ef, amp] of [["resistance", 255], ["slowness", 255], ["weakness", 255]]) e.addEffect(ef, 20000000, { amplifier: amp, showParticles: false });
  const p = await sim(x, z, "SimNpc" + slot);
  const h0 = p.getComponent("health").currentValue, at = { ...e.location };
  p.lookAtEntity(e);
  for (let i = 0; i < 3; i++) { p.attackEntity(e); await sleep(10); }
  p.interactWithEntity(e); await sleep(10);
  await sleep(80);
  const moved = e.isValid ? Math.hypot(e.location.x - at.x, e.location.z - at.z).toFixed(1) : "gone";
  const hp = e.isValid ? e.getComponent("health")?.currentValue : "gone";
  say("npcmob_" + t, `hit ${npcSeen.hit.has(e.id) ? "yes" : "NO"}, interact ${npcSeen.use.has(e.id) ? "yes" : "NO"}, moved ${moved}, its hp ${hp}, player hp ${h0} -> ${p.getComponent("health").currentValue}`);
  bye(p); try { e.remove(); } catch {}
};

// archaeology: hold use with a brush on suspicious sand until it turns into sand and drops its find
T.brush = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 1} -61 ${z} suspicious_sand`);
  cmd(`setblock ${x + 1} -62 ${z} stone`);
  if (block(x + 1, -61, z)?.typeId !== "minecraft:suspicious_sand") say("brush", "SETUP FAILED", block(x + 1, -61, z)?.typeId);
  const p = await sim(x, z, "SimBrush");
  p.setItem(new ItemStack("minecraft:brush", 1), 0, true);
  p.lookAtBlock({ x: x + 1, y: -61, z });
  const was = block(x + 1, -61, z)?.typeId;
  let progress = [];
  p.useItemInSlotOnBlock(0, { x: x + 1, y: -61, z }, Direction.Up);  // held: not released until stopUsingItem
  for (let t = 0; t < 12; t++) {
    await sleep(10);
    progress.push(state(x + 1, -61, z, "brushed_progress") ?? block(x + 1, -61, z)?.typeId?.replace("minecraft:", ""));
  }
  p.stopUsingItem();
  say("brush", `before ${was}, progress ${progress.join(",")}, after ${block(x + 1, -61, z)?.typeId}, drops [${items(x + 1, -60, z)}], brush left ${heldId(p)}`);
  bye(p);
};

// trial key on a vault: the key goes in, the vault ejects its loot
T.vault = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 1} -60 ${z} vault`);
  const p = await sim(x - 1, z, "SimVault");
  p.setItem(new ItemStack("minecraft:trial_key", 1), 0, true);
  p.lookAtBlock({ x: x + 1, y: -60, z });
  await sleep(5);
  const r = p.useItemInSlotOnBlock(0, { x: x + 1, y: -60, z }, Direction.West);
  const seen = [];
  for (let t = 0; t < 10; t++) { await sleep(10); seen.push(state(x + 1, -60, z, "vault_state")); }
  say("vault", `use=${r}, states ${[...new Set(seen)].join(">")}, key left ${heldId(p)}, drops [${items(x + 1, -60, z, 6)}]`);
  bye(p);
};

// sculk sensor: a walking player sets it off, a sneaking one does not
T.sculk = async () => {
  for (const sneak of [false, true]) {
    const { x, z } = await corner();
    cmd(`setblock ${x} -60 ${z + 3} sculk_sensor`);
    await sleep(40);
    const p = await sim(x - 6, z, sneak ? "SimSneak" : "SimWalk");
    p.isSneaking = sneak;
    await sleep(40);
    const phases = new Set();
    p.moveToLocation({ x: x + 6.5, y: -60, z: z + 0.5 }, { speed: sneak ? 0.3 : 1 });
    for (let t = 0; t < 100; t++) { await sleep(2); phases.add(state(x, -60, z + 3, "sculk_sensor_phase")); }
    say("sculk", `${sneak ? "sneaking" : "walking"}: phases seen ${[...phases].join(",")} (0 idle, 1 active, 2 cooldown), player moved to x ${p.location.x.toFixed(1)}, sneaking=${p.isSneaking}`);
    bye(p);
  }
};

// a wind charge thrown at the feet launches the player up
T.wind = async () => {
  const { x, z } = await corner();
  const p = await sim(x, z, "SimWind");
  p.setItem(new ItemStack("minecraft:wind_charge", 4), 0, true);
  p.lookAtLocation({ x: x + 0.5, y: -61, z: z + 0.5 });
  await sleep(5);
  p.jump(); await sleep(2);
  const r = p.useItemInSlot(0);
  let top = p.location.y;
  for (let t = 0; t < 40; t++) { await sleep(1); top = Math.max(top, p.location.y); }
  say("wind", `use=${r}, highest y ${top.toFixed(1)} (stands at -60), charges left ${held(p)?.amount ?? 0}`);
  bye(p);
};

// slime floor: a fall bounces the player back up
T.slime = async () => {
  const { x, z } = await corner();
  cmd(`fill ${x - 1} -61 ${z - 1} ${x + 1} -61 ${z + 1} slime`);
  const p = await sim(x, z + 4, "SimSlime");
  p.teleport({ x: x + 0.5, y: -52, z: z + 0.5 });
  let low = 0, top = -999, landed = false;
  for (let t = 0; t < 60; t++) {
    await sleep(1);
    const y = p.location.y;
    if (y < -59.5) landed = true;
    if (landed) top = Math.max(top, y);
  }
  say("slime", `dropped from -52 (8 up): after landing rose to y ${top.toFixed(1)}, health ${p.getComponent("health")?.currentValue}`);
  bye(p);
};

// scaffolding: jump inside to climb, in Adventure
T.scaffold = async () => {
  const { x, z } = await corner();
  cmd(`fill ${x + 1} -60 ${z} ${x + 1} -55 ${z} scaffolding`);
  const p = await sim(x, z, "SimScaf");
  p.moveToLocation({ x: x + 1.5, y: -60, z: z + 0.5 });
  await sleep(20);
  let top = p.location.y;
  for (let t = 0; t < 40; t++) { p.jump(); await sleep(3); top = Math.max(top, p.location.y); }
  say("scaffold", `in the column at x ${p.location.x.toFixed(1)}; highest y ${top.toFixed(1)} (column top -55)`);
  bye(p);
};

// minecart on powered rails: get in, ride to the end
T.minecart = async () => {
  const { x, z } = await corner();
  cmd(`fill ${x - 5} -61 ${z} ${x + 6} -61 ${z} redstone_block`);
  cmd(`fill ${x - 5} -60 ${z} ${x + 6} -60 ${z} golden_rail`);
  await sleep(10);
  cmd(`summon minecart ${x - 4} -60 ${z}`);
  await sleep(5);
  const cart = dim().getEntities({ location: { x: x - 4, y: -60, z }, maxDistance: 3, type: "minecraft:minecart" })[0];
  const p = await sim(x - 4, z + 1, "SimCart");
  const r = cart ? p.interactWithEntity(cart) : "no cart";
  await sleep(5);
  const rid = p.getComponent("riding")?.entityRidingOn?.typeId;
  await sleep(60);
  say("minecart", `interact=${r}, riding ${rid ?? "nothing"}, cart at x ${cart?.location.x.toFixed(1)} (start ${x - 4}, rails end ${x + 6})`);
  bye(p);
  try { cart?.remove(); } catch {}
};

// compass on a lodestone: becomes a lodestone compass that points there
T.lodestone = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 1} -60 ${z} lodestone`);
  const p = await sim(x, z, "SimLode");
  p.setItem(new ItemStack("minecraft:compass", 1), 0, true);
  p.lookAtBlock({ x: x + 1, y: -60, z });
  await sleep(5);
  const r = p.useItemInSlotOnBlock(0, { x: x + 1, y: -60, z }, Direction.West);
  await sleep(5);
  say("lodestone", `use=${r}, holds ${heldId(p)}`);
  bye(p);
};

// bell: ring by interacting
T.bell = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 1} -60 ${z} bell ["attachment"="standing","direction"=1]`);
  const p = await sim(x, z, "SimBell");
  p.lookAtBlock({ x: x + 1, y: -60, z });
  await sleep(5);
  const r = p.interactWithBlock({ x: x + 1, y: -60, z }, Direction.West);
  const seen = new Set();
  for (let t = 0; t < 20; t++) { seen.add(state(x + 1, -60, z, "toggle_bit")); await sleep(1); }
  say("bell", `interact=${r}, toggle_bit seen ${[...seen].join(",")}`);
  bye(p);
};

// chiseled bookshelf: put a book in, take it out
T.bookshelf = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 1} -60 ${z} chiseled_bookshelf ["direction"=1]`);
  const p = await sim(x, z, "SimBooks");
  p.setItem(new ItemStack("minecraft:book", 1), 0, true);
  p.lookAtBlock({ x: x + 1, y: -60, z });
  await sleep(5);
  const s0 = state(x + 1, -60, z, "books_stored");
  const r = p.useItemInSlotOnBlock(0, { x: x + 1, y: -60, z }, Direction.West, { x: 0.25, y: 0.75, z: 0 });
  await sleep(5);
  say("bookshelf", `use=${r}, books_stored ${s0} -> ${state(x + 1, -60, z, "books_stored")}, holds ${heldId(p)}, facing_direction tried 1`);
  bye(p);
};

// copper bulb: each button press toggles it, it stays lit without power
T.bulb = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 2} -60 ${z} copper_bulb`);
  cmd(`setblock ${x + 1} -60 ${z} stone_button ["facing_direction"=4]`);
  const p = await sim(x, z, "SimBulb");
  const lit = [];
  for (let i = 0; i < 2; i++) {
    p.lookAtBlock({ x: x + 1, y: -60, z }); await sleep(3);
    p.interactWithBlock({ x: x + 1, y: -60, z }, Direction.West);
    await sleep(40);
    lit.push(state(x + 2, -60, z, "lit"));
  }
  say("bulb", `lit after press 1: ${lit[0]}, after press 2 (button released between): ${lit[1]}`);
  bye(p);
};

// decorated pot: can an Adventure player break it (a smashable "find the key" pot)?
T.pot = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 1} -60 ${z} decorated_pot`);
  const p = await sim(x, z, "SimPot");
  p.lookAtBlock({ x: x + 1, y: -60, z }); await sleep(3);
  const r = p.breakBlock({ x: x + 1, y: -60, z }, Direction.West);
  await sleep(30);
  say("pot", `break=${r}, block now ${block(x + 1, -60, z)?.typeId}`);
  bye(p);
};

// item frame: put an item in, turn it - the comparator behind reads the turn (an Adventure dial puzzle)
T.frame = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 2} -60 ${z} stone`);
  cmd(`setblock ${x + 1} -60 ${z} frame ["facing_direction"=4]`);
  cmd(`setblock ${x + 3} -60 ${z} comparator ["direction"=1]`);
  cmd(`setblock ${x + 4} -60 ${z} redstone_wire`);
  const p = await sim(x, z, "SimFrame");
  p.setItem(new ItemStack("minecraft:arrow", 1), 0, true);
  p.lookAtBlock({ x: x + 1, y: -60, z }); await sleep(5);
  const sig = [];
  for (let i = 0; i < 3; i++) {
    p.useItemInSlotOnBlock(0, { x: x + 1, y: -60, z }, Direction.West);
    await sleep(10);
    sig.push(state(x + 4, -60, z, "redstone_signal"));
  }
  say("frame", `signal after 3 uses (put in, turn, turn): ${sig.join(",")}, holds ${heldId(p)}`);
  bye(p);
};

// brush that may "destroy" suspicious sand (the Adventure item rule): does brushing work then?
T.brushcd = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 1} -61 ${z} suspicious_sand`);
  const p = await sim(x, z, "SimBrush2");
  const b = new ItemStack("minecraft:brush", 1); b.setCanDestroy(["minecraft:suspicious_sand", "minecraft:suspicious_gravel"]);
  p.setItem(b, 0, true);
  p.lookAtBlock({ x: x + 1, y: -61, z });
  const progress = [];
  for (let t = 0; t < 40; t++) { p.useItemInSlotOnBlock(0, { x: x + 1, y: -61, z }, Direction.Up); await sleep(3); progress.push(state(x + 1, -61, z, "brushed_progress") ?? block(x + 1, -61, z)?.typeId?.replace("minecraft:", "")); }
  p.stopUsingItem();
  say("brushcd", `can_destroy brush, clicks every 3 ticks: progress ${progress.join(",")}, after ${block(x + 1, -61, z)?.typeId}`);
  bye(p);
};

// an arrow shot onto a decorated pot: does it break (a pot to smash from afar, in Adventure)?
T.potarrow = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 1} -60 ${z} decorated_pot`);
  const p = await sim(x - 6, z, "SimPotA");
  cmd(`summon arrow ${x + 1.5} -52 ${z + 0.5}`);
  await sleep(40);
  say("potarrow", `arrow dropped on it: block now ${block(x + 1, -60, z)?.typeId}, drops [${items(x + 1, -60, z)}]`);
  bye(p);
};

// item frame: does the script see each use (put in, turn), so a dial puzzle can count turns itself?
T.frameev = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x + 2} -60 ${z} stone`);
  cmd(`setblock ${x + 1} -60 ${z} frame ["facing_direction"=4]`);
  let n = 0; const ids = new Set();
  const sub = world.afterEvents.playerInteractWithBlock.subscribe((ev) => { if (ev.block.x === x + 1 && ev.block.z === z) { n++; ids.add(ev.block.typeId); } });
  const p = await sim(x, z, "SimFrameEv");
  p.setItem(new ItemStack("minecraft:arrow", 1), 0, true);
  p.lookAtBlock({ x: x + 1, y: -60, z }); await sleep(5);
  for (let i = 0; i < 3; i++) { p.interactWithBlock({ x: x + 1, y: -60, z }, Direction.West); await sleep(10); }
  world.afterEvents.playerInteractWithBlock.unsubscribe(sub);
  say("frameev", `3 interactions -> ${n} events on ${[...ids]}, holds ${heldId(p)}`);
  bye(p);
};

// soul sand under water: a bubble column lifts a player (a water elevator)
T.bubble = async () => {
  const { x, z } = await corner();
  cmd(`fill ${x + 1} -61 ${z - 1} ${x + 3} -50 ${z + 1} glass`);
  cmd(`fill ${x + 2} -61 ${z} ${x + 2} -61 ${z} soul_sand`);
  cmd(`fill ${x + 2} -60 ${z} ${x + 2} -51 ${z} water`);
  cmd(`setblock ${x + 1} -60 ${z} air`); cmd(`setblock ${x + 1} -59 ${z} air`);
  await sleep(40);
  const p = await sim(x, z, "SimBubble");
  p.teleport({ x: x + 2.5, y: -60, z: z + 0.5 });
  let top = -99; for (let t = 0; t < 80; t++) { await sleep(1); top = Math.max(top, p.location.y); }
  say("bubble", `entered the column at -60: highest y ${top.toFixed(1)} (water top -51)`);
  bye(p);
};

// powder snow: a player sinks; with leather boots walks on it
T.snow = async () => {
  for (const boots of [false, true]) {
    const { x, z } = await corner();
    cmd(`fill ${x + 1} -62 ${z - 1} ${x + 4} -61 ${z + 1} powder_snow`);
    const p = await sim(x, z, boots ? "SimBoots" : "SimSnow");
    if (boots) cmd(`replaceitem entity SimBoots slot.armor.feet 0 leather_boots`);
    await sleep(5);
    p.moveToLocation({ x: x + 5.5, y: -60, z: z + 0.5 });
    let low = 99; for (let t = 0; t < 60; t++) { await sleep(1); low = Math.min(low, p.location.y); }
    say("snow", `${boots ? "leather boots" : "no boots"}: lowest y ${low.toFixed(1)} (walking level -60), reached x ${p.location.x.toFixed(1)} of ${x + 5.5}`);
    bye(p);
  }
};

// ender pearl in Adventure: thrown, the player lands where it hits
T.pearl = async () => {
  const { x, z } = await corner();
  const p = await sim(x - 5, z, "SimPearl");
  p.setItem(new ItemStack("minecraft:ender_pearl", 2), 0, true);
  p.lookAtLocation({ x: x + 5, y: -58, z: z + 0.5 }); await sleep(5);
  const r = p.useItemInSlot(0);
  await sleep(60);
  say("pearl", `use=${r}, player moved from x ${x - 4.5} to x ${p.location.x.toFixed(1)}, pearls left ${held(p)?.amount ?? 0}`);
  bye(p);
};

// tripwire across a path: walking through trips it, sneaking too?
T.tripwire = async () => {
  for (const sneak of [false, true]) {
    const { x, z } = await corner();
    cmd(`setblock ${x + 2} -60 ${z - 2} tripwire_hook ["direction"=0]`);
    cmd(`setblock ${x + 2} -60 ${z + 2} tripwire_hook ["direction"=2]`);
    cmd(`fill ${x + 2} -60 ${z - 1} ${x + 2} -60 ${z + 1} trip_wire`);
    await sleep(10);
    const p = await sim(x - 2, z, sneak ? "SimTripS" : "SimTrip");
    p.isSneaking = sneak; await sleep(5);
    p.moveToLocation({ x: x + 6.5, y: -60, z: z + 0.5 }, { speed: sneak ? 0.3 : 1 });
    const seen = new Set(); for (let t = 0; t < 80; t++) { await sleep(1); seen.add(state(x + 2, -60, z - 2, "powered_bit")); }
    say("tripwire", `${sneak ? "sneaking" : "walking"}: hook powered seen ${[...seen].join(",")}, wire state ${JSON.stringify(block(x + 2, -60, z)?.permutation.getAllStates())}`);
    bye(p);
  }
};

// the engine's WATCH (template/scripts/hooks.js, same code): each block set off by a player calls its handler once
T.watch = async () => {
  const st = (b, k) => { try { return b.permutation.getState(k); } catch { return undefined; } };
  const WATCH = {
    "minecraft:vault": (b) => st(b, "vault_state") === "ejecting",
    "minecraft:sculk_sensor": (b) => st(b, "sculk_sensor_phase") === 1,
    "minecraft:decorated_pot": (b) => b.typeId !== "minecraft:decorated_pot",
    "minecraft:chiseled_bookshelf": (b) => `books:${st(b, "books_stored")}`,
    "minecraft:bell": (b) => st(b, "toggle_bit") === true,
    "minecraft:copper_bulb": (b) => `lit:${st(b, "lit")}`,
  };
  const { x, z } = await corner();
  const F = [
    { id: "v", block: "minecraft:vault", x: x + 3, y: -60, z: z - 3 },
    { id: "s", block: "minecraft:sculk_sensor", x: x - 5, y: -60, z: z + 5 },
    { id: "p", block: "minecraft:decorated_pot", x: x + 3, y: -60, z: z + 3 },
    { id: "k", block: "minecraft:chiseled_bookshelf", x: x - 3, y: -60, z: z - 3 },
    { id: "b", block: "minecraft:bell", x: x + 5, y: -60, z: z },
    { id: "u", block: "minecraft:copper_bulb", x: x - 3, y: -60, z: z + 3 },
  ];
  const ST = { "minecraft:chiseled_bookshelf": ' ["direction"=1]', "minecraft:bell": ' ["attachment"="standing","direction"=1]' };
  for (const f of F) cmd(`setblock ${f.x} ${f.y} ${f.z} ${f.block.replace("minecraft:", "")}${ST[f.block] ?? ""}`);
  cmd(`setblock ${x - 2} -60 ${z + 3} stone_button ["facing_direction"=5]`);
  await sleep(60);  // the sculk sensor settles
  const fired = {}, last = new Map();
  const tick = system.runInterval(() => {
    for (const f of F) {
      const b = dim().getBlock(f); if (!b) continue;
      const now = WATCH[f.block](b), was = last.get(f.id); last.set(f.id, now);
      if (was === undefined || now === was || now === false) continue;
      fired[f.id] = (fired[f.id] ?? 0) + 1;
    }
  }, 2);
  const p = await sim(x, z, "SimWatch");
  await sleep(60);
  const quiet = JSON.stringify(fired);
  const at = (f) => ({ x: f.x, y: f.y, z: f.z });
  const goWest = async (f) => { p.teleport({ x: f.x - 0.5, y: -60, z: f.z + 0.5 }); await sleep(5); p.lookAtBlock(at(f)); await sleep(3); };  // stand west of it, like the single tests
  p.setItem(new ItemStack("minecraft:trial_key", 1), 0, true); await goWest(F[0]); await sleep(40); p.useItemInSlotOnBlock(0, at(F[0]), Direction.West); await sleep(60);
  p.setItem(new ItemStack("minecraft:book", 1), 0, true); await goWest(F[3]); p.useItemInSlotOnBlock(0, at(F[3]), Direction.West, { x: 0.25, y: 0.75, z: 0 }); await sleep(10);
  await goWest(F[4]); p.interactWithBlock(at(F[4]), Direction.West); await sleep(20);
  p.teleport({ x: x + 0.5, y: -60, z: z + 0.5 }); await sleep(30);
  p.lookAtBlock({ x: x - 2, y: -60, z: z + 3 }); await sleep(3); p.interactWithBlock({ x: x - 2, y: -60, z: z + 3 }, Direction.East); await sleep(40);
  cmd(`summon arrow ${F[2].x + 0.5} -52 ${F[2].z + 0.5}`); await sleep(40);
  p.moveToLocation({ x: x - 5.5, y: -60, z: z + 3.5 }); await sleep(60);
  system.clearRun(tick);
  say("watch", `standing still: ${quiet} | after vault, book, bell, button, arrow on pot, walk past sculk: ${JSON.stringify(fired)} (want v,k,b,u,p,s once each)`);
  bye(p);
};

// play.sh moves the bot by teleport: does a teleport next to a sculk sensor set it off?
T.sculktp = async () => {
  const { x, z } = await corner();
  cmd(`setblock ${x} -60 ${z + 3} sculk_sensor`);
  await sleep(60);
  const p = await sim(x - 7, z, "SimTp");
  await sleep(60);
  const phases = new Set();
  for (const dx of [-3, 0, 3, 7]) { p.teleport({ x: x + dx + 0.5, y: -60, z: z + 0.5 }); for (let t = 0; t < 20; t++) { await sleep(1); phases.add(state(x, -60, z + 3, "sculk_sensor_phase")); } }
  say("sculktp", `teleported past it in 4 hops: phases seen ${[...phases].join(",")}`);
  bye(p);
};

// a built world's engine (NT_PACK=<world _bp> start): its watched FIXTURES near (20, 8), (23, 8), (20, -8), (23, -8) -
// the world's handlers print "NTH <id>"; here a player sets each one off
const fmt = (l) => `${l.x.toFixed(1)} ${l.y.toFixed(1)} ${l.z.toFixed(1)}`;
const st0 = (l) => block(l.x, l.y, l.z)?.permutation.getState("vault_state");
T.engine = async () => {
  const find = (x, z, id) => { for (let y = -63; y < 40; y++) { const b = block(x, y, z); if (b?.typeId === id) return { x, y, z }; } };
  const v = find(20, 8, "minecraft:vault"), pot = find(23, 8, "minecraft:decorated_pot"), sk = find(20, -8, "minecraft:sculk_sensor"), bl = find(23, -8, "minecraft:bell");
  say("engine", `found vault ${JSON.stringify(v)} pot ${JSON.stringify(pot)} sculk ${JSON.stringify(sk)} bell ${JSON.stringify(bl)}`);
  if (!v || !pot || !sk || !bl) return;
  const p = gt.spawnSimulatedPlayer({ dimension: dim(), x: v.x - 0.5, y: v.y, z: v.z + 0.5 }, "SimEngine", GameMode.Adventure);
  await sleep(60);
  p.teleport({ x: v.x - 0.5, y: v.y, z: v.z + 0.5 }); await sleep(40);  // the world sends a new player to its camp first
  const vs = [st0(v)];
  p.setItem(new ItemStack("minecraft:trial_key", 1), 0, true); p.lookAtBlock(v); await sleep(5); const used = p.useItemInSlotOnBlock(0, v, Direction.West);
  for (let t = 0; t < 8; t++) { await sleep(5); vs.push(st0(v)); }
  say("engine", `vault: player at ${fmt(p.location)}, use=${used}, states ${[...new Set(vs)].join(">")}, key left ${heldId(p)}`);
  const over = []; for (let y = pot.y + 1; y <= pot.y + 9; y++) { const t = block(pot.x, y, pot.z)?.typeId; if (t !== "minecraft:air") over.push(`${y}:${t}`); }
  cmd(`summon arrow ${pot.x + 0.5} ${pot.y + 8} ${pot.z + 0.5}`); await sleep(40);
  say("engine", `pot: blocks over it [${over}], now ${block(pot.x, pot.y, pot.z)?.typeId}`);
  p.teleport({ x: bl.x - 0.5, y: bl.y, z: bl.z + 0.5 }); await sleep(30); p.lookAtBlock(bl); await sleep(3); p.interactWithBlock(bl, Direction.West); await sleep(20);
  const ph = new Set(); p.moveToLocation({ x: sk.x + 0.5, y: sk.y, z: sk.z + 3.5 });
  for (let t = 0; t < 60; t++) { await sleep(1); ph.add(block(sk.x, sk.y, sk.z)?.permutation.getState("sculk_sensor_phase")); }
  say("engine", `sculk: phases ${[...ph]}, player at ${fmt(p.location)}`);
  say("engine", "done: the world's log should show NTH ntv, ntp, ntb, nts");
  bye(p);
};

// placed by a script (setType / setPermutation, as the engine's FIXTURES are) instead of /setblock: same behaviour?
T.scriptplace = async () => {
  const { x, z } = await corner();
  block(x + 1, -60, z).setType("minecraft:vault");
  block(x + 4, -60, z).setPermutation(BlockPermutation.resolve("minecraft:decorated_pot"));
  const p = await sim(x - 1, z, "SimScript");
  p.setItem(new ItemStack("minecraft:trial_key", 1), 0, true);
  p.lookAtBlock({ x: x + 1, y: -60, z }); await sleep(40);
  const used = p.useItemInSlotOnBlock(0, { x: x + 1, y: -60, z }, Direction.West);
  const vs = new Set(); for (let t = 0; t < 10; t++) { await sleep(5); vs.add(state(x + 1, -60, z, "vault_state")); }
  cmd(`summon arrow ${x + 4.5} -52 ${z + 0.5}`); await sleep(40);
  say("scriptplace", `vault by setType: use=${used}, states ${[...vs].join(">")}, key left ${heldId(p)}, drops [${items(x + 1, -60, z, 3)}] | pot by setPermutation, arrow: now ${block(x + 4, -60, z)?.typeId}`);
  bye(p);
};

// the world's sculk fixture at (20, -8): set off by a player landing next to it? then the same after /setblock
T.sculkhere = async () => {
  let sk; for (let y = -63; y < 40 && !sk; y++) if (block(20, y, -8)?.typeId === "minecraft:sculk_sensor") sk = { x: 20, y, z: -8 };
  if (!sk) return say("sculkhere", "no sensor");
  const p = gt.spawnSimulatedPlayer({ dimension: dim(), x: 26.5, y: sk.y, z: -7.5 }, "SimSk", GameMode.Adventure);
  await sleep(60);
  for (const how of ["as the engine placed it", "after /setblock"]) {
    if (how !== "as the engine placed it") { cmd(`setblock ${sk.x} ${sk.y} ${sk.z} sculk_sensor`); await sleep(60); }
    p.teleport({ x: 28.5, y: sk.y, z: -7.5 }); await sleep(40);
    const ph = new Set();
    for (const dx of [5, 3, 2]) { p.teleport({ x: sk.x + dx + 0.5, y: sk.y, z: sk.z + 0.5 }); for (let t = 0; t < 20; t++) { await sleep(1); ph.add(block(sk.x, sk.y, sk.z)?.permutation.getState("sculk_sensor_phase")); } }
    say("sculkhere", `${how}: phases ${[...ph]} (player ${fmt(p.location)}, sensor y ${sk.y}, below it ${block(sk.x, sk.y - 1, sk.z)?.typeId})`);
  }
  bye(p);
};

let busy = false;
system.afterEvents.scriptEventReceive.subscribe(async (e) => {
  if (e.id !== "nt:run" || busy) return;
  busy = true; slot = 0;
  // the test corners must be loaded before a test sets blocks there (a command in an unloaded chunk fails quietly)
  if (!world.getDynamicProperty("nt_area")) { cmd("tickingarea add -16 -64 -16 400 -40 16 nt"); world.setDynamicProperty("nt_area", true); await sleep(100); }
  cmd("gamerule domobspawning false"); cmd("time set noon");
  await sleep(20);
  const names = e.message.trim() === "all" || !e.message.trim() ? Object.keys(T) : e.message.trim().split(/\s+/);
  for (const nm of names) {
    const [n, m] = nm.split("@"); MODE = m === "creative" ? GameMode.Creative : GameMode.Adventure;
    if (!T[n]) { say(n, "no such test"); continue; }
    if (m) say(n, "as", MODE);
    try { await T[n](); } catch (err) { say(n, "ERROR", String(err), err?.stack ?? ""); }
  }
  console.warn("NT DONE");
  busy = false;
});
system.run(() => console.warn("NT READY gametest:", typeof gt.spawnSimulatedPlayer));
