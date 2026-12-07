// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Shared helpers: log, sleep, blocks (fill, setBlock), ticking areas, forms, items, per-player data.
import { system, world, ItemStack, EnchantmentType, BlockVolume, ItemLockMode } from "@minecraft/server";
import { FormCancelationReason } from "@minecraft/server-ui";

/** The pack prefix: tags, dynamic properties and script events start with it (tpl_mob, tpl:dbg). */
export const PFX = "tpl";

export function log(msg) {
  console.warn(`[TEMPLATE_NAME] ${msg}`);
}

export const sleep = (ticks) => new Promise((resolve) => system.runTimeout(resolve, ticks));
export const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const mcId = (id) => (id.includes(":") ? id : "minecraft:" + id);
export const ow = () => world.getDimension("minecraft:overworld");
export const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Shows a form, waiting while the player is busy (chat open, NPC dialogue closing...). */
export async function showForm(player, form) {
  for (let i = 0; i < 40; i++) {
    let res;
    try {
      res = await form.show(player);
    } catch {
      return undefined; // player left
    }
    if (res.canceled && res.cancelationReason === FormCancelationReason.UserBusy) {
      await sleep(5);
      continue;
    }
    return res;
  }
  return undefined;
}

export function title(player, text, sub, stay = 60) {
  try {
    player.onScreenDisplay.setTitle(text, { subtitle: sub, fadeInDuration: 10, stayDuration: stay, fadeOutDuration: 20 });
  } catch {}
}
export function sound(player, id, pitch = 1, volume = 1) {
  try {
    player.playSound(id, { pitch, volume });
  } catch {}
}
export const everyone = () => world.getPlayers();
export function tellAll(msg) {
  for (const p of everyone()) p.sendMessage(msg);
}
export function soundAll(id, pitch = 1) {
  for (const p of everyone()) sound(p, id, pitch);
}

// ── Blocks ──────────────────────────────────────────────────────────────────
const MAX_FILL = 32768;
/** fillBlocks that clamps to the world height and splits volumes over the 32768-block limit. */
export function fill(a, b, block, opts) {
  const lo = { x: Math.min(a.x, b.x), y: Math.max(-64, Math.min(a.y, b.y)), z: Math.min(a.z, b.z) };
  const hi = { x: Math.max(a.x, b.x), y: Math.min(319, Math.max(a.y, b.y)), z: Math.max(a.z, b.z) };
  if (hi.y < lo.y) return;
  const dx = hi.x - lo.x + 1;
  const dy = hi.y - lo.y + 1;
  const dz = hi.z - lo.z + 1;
  if (dx * dy * dz > MAX_FILL) {
    // split along the longest side
    if (dx >= dy && dx >= dz) {
      const m = lo.x + Math.floor(dx / 2) - 1;
      fill(lo, { ...hi, x: m }, block, opts);
      fill({ ...lo, x: m + 1 }, hi, block, opts);
    } else if (dy >= dz) {
      const m = lo.y + Math.floor(dy / 2) - 1;
      fill(lo, { ...hi, y: m }, block, opts);
      fill({ ...lo, y: m + 1 }, hi, block, opts);
    } else {
      const m = lo.z + Math.floor(dz / 2) - 1;
      fill(lo, { ...hi, z: m }, block, opts);
      fill({ ...lo, z: m + 1 }, hi, block, opts);
    }
    return;
  }
  ow().fillBlocks(new BlockVolume(lo, hi), block, opts);
}
export function setBlock(p, block) {
  // like fill: blocks outside the world height are skipped, not an error (2026-12-07 terem: a post from 3 below a pond's
  // bottom reached y -65, getBlock threw and the whole structure function stopped after its first post)
  if (p.y < -64 || p.y > 319) return true;
  const b = ow().getBlock(p);
  if (!b) return false;
  if (typeof block === "string") b.setType(block);
  else b.setPermutation(block);
  return true;
}
export function blockId(p) {
  try {
    return ow().getBlock(p)?.typeId;
  } catch {
    return undefined;
  }
}

export function runJobAsync(gen) {
  return new Promise((resolve) => {
    system.runJob(
      (function* () {
        try {
          yield* gen;
        } catch (e) {
          log(`job error: ${e}\n${e?.stack}`);
        }
        resolve();
      })()
    );
  });
}

/** Keeps an area loaded for a while (world building, NPC places). */
// A ticking area holds at most 100 chunks, so a big area (a deep map: Z_HALF > ~95) is split into
// strips along z, one ticking area each (name, name_1, name_2...).
const AREA_PARTS = new Map();
export async function loadArea(name, a, b, seconds = 120) {
  const d = ow();
  const cx0 = Math.floor(a.x / 16), cx1 = Math.floor(b.x / 16), cz0 = Math.floor(a.z / 16), cz1 = Math.floor(b.z / 16);
  const rows = Math.max(1, Math.floor(100 / (cx1 - cx0 + 1)));
  const names = [];
  for (let cz = cz0, k = 0; cz <= cz1; cz += rows, k++) {
    const n = k ? `${name}_${k}` : name;
    const z0 = Math.max(a.z, cz * 16), z1 = Math.min(b.z, (cz + rows) * 16 - 1);
    names.push(n);
    try {
      const r = d.runCommand(`tickingarea add ${a.x} 0 ${z0} ${b.x} 0 ${z1} ${n} true`);
      if (!r.successCount) log(`tickingarea ${n}: not added`);
    } catch (e) {
      log(`tickingarea ${n}: ${e}`);
    }
  }
  AREA_PARTS.set(name, names);
  const pts = [];
  for (let x = a.x; x <= b.x + 15; x += 16) for (let z = a.z; z <= b.z + 15; z += 16) pts.push({ x: Math.min(x, b.x), y: 0, z: Math.min(z, b.z) });
  for (let i = 0; i < seconds * 2; i++) {
    if (pts.every((p) => { try { return d.isChunkLoaded(p); } catch { return false; } })) {
      await sleep(10); // chunks start ticking a moment after they load
      return true;
    }
    await sleep(10);
  }
  log(`area ${name} did not load`);
  return false;
}
export async function unloadArea(name) {
  for (const n of AREA_PARTS.get(name) ?? [name])
    try {
      ow().runCommand(`tickingarea remove ${n}`);
    } catch {}
  AREA_PARTS.delete(name);
  await sleep(10);
}

// ── Items & inventory ───────────────────────────────────────────────────────
export function makeItem(spec, amount) {
  const item = new ItemStack(mcId(spec.id), amount ?? spec.n ?? 1);
  if (spec.name) item.nameTag = spec.name;
  if (spec.lore) item.setLore(spec.lore);
  if (spec.keep) item.keepOnDeath = true;
  if (spec.lock) item.lockMode = ItemLockMode.inventory;
  if (spec.ench) {
    const comp = item.getComponent("minecraft:enchantable");
    for (const [e, lvl] of spec.ench) {
      try {
        comp?.addEnchantment({ type: new EnchantmentType(e), level: lvl });
      } catch (err) {
        log(`enchant ${e} ${lvl} on ${spec.id} failed: ${err}`);
      }
    }
  }
  return item;
}

export const inventory = (p) => p.getComponent("minecraft:inventory")?.container;

/** Gives items; whatever does not fit is dropped at the player's feet. */
export function giveItem(player, spec) {
  const n = spec.n ?? 1;
  const inv = inventory(player);
  const max = new ItemStack(mcId(spec.id)).maxAmount;
  let left = n;
  while (left > 0) {
    const stack = makeItem(spec, Math.min(left, max));
    left -= stack.amount;
    const rest = inv?.addItem(stack);
    if (rest) player.dimension.spawnItem(rest, player.location);
  }
}

/** Equips armour into the right slot (or gives it if the slot is taken by something better). */
export function equip(player, spec, slot) {
  try {
    const eq = player.getComponent("minecraft:equippable");
    eq.setEquipment(slot, makeItem(spec, 1));
  } catch {
    giveItem(player, spec);
  }
}

export function countNamed(player, name) {
  const inv = inventory(player);
  let n = 0;
  if (!inv) return 0;
  for (let i = 0; i < inv.size; i++) {
    const it = inv.getItem(i);
    if (it?.nameTag === name) n += it.amount;
  }
  return n;
}
export function removeNamed(player, name, max = Infinity) {
  const inv = inventory(player);
  let left = max;
  if (!inv) return 0;
  for (let i = 0; i < inv.size && left > 0; i++) {
    const it = inv.getItem(i);
    if (it?.nameTag !== name) continue;
    if (it.amount <= left) {
      left -= it.amount;
      inv.setItem(i, undefined);
    } else {
      it.amount -= left;
      inv.setItem(i, it);
      left = 0;
    }
  }
  return max - left;
}

// ── Per-player data ─────────────────────────────────────────────────────────
export function getP(player) {
  try {
    return JSON.parse(player.getDynamicProperty("tpl:p") ?? "{}");
  } catch {
    return {};
  }
}
export function setP(player, data) {
  player.setDynamicProperty("tpl:p", JSON.stringify(data));
}

export function bar(frac, n = 20, on = "§c", off = "§8") {
  const k = Math.max(0, Math.min(n, Math.round(frac * n)));
  return on + "|".repeat(k) + off + "|".repeat(n - k);
}
