// Vanilla mechanics tried by a simulated player in Adventure mode (the mode of every worldforge world).
// scriptevent nt:run <name|all> - each test prints "NT <name>: ..." lines, the run ends with "NT DONE".
// A test builds its own corner of the flat world (ground y -61, players stand at -60), 24 blocks apart.
import { system, world, GameMode, ItemStack, Direction } from "@minecraft/server";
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
