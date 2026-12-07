// A prefab card: what an author needs to put a story into a ready-made building, in ~60 lines.
//   node tools/worldkit/prefab/card.mjs <prefab.json> [--plan <floor>]
// Reads the IBlockVolume JSON (the same blocks as the .mcstructure) and finds:
//   floors   heights where many places to stand are
//   rooms    areas on one floor closed by walls and doors (doors split rooms)
//   doors    door blocks between two rooms (a barrier there closes the way), and the entrances
//   stairs   rooms on different floors joined by stairs or ladders
//   anchors  per room: a free spot in the middle (NPC, plate), and the notable blocks inside
// All positions are relative to the prefab's corner (dx, dy, dz from its north-west-bottom block);
// in structures.js use prefabAt(id, dx, dy, dz) to get world coordinates.
// --plan <floor> prints that floor as a map: # wall, . floor, D door, S stairs, letters = rooms.
import { readFileSync } from "node:fs";

const [file, ...opt] = process.argv.slice(2);
if (!file) { console.error("usage: node card.mjs <prefab.json> [--plan <floor>]"); process.exit(1); }
const V = JSON.parse(readFileSync(file, "utf8"));
const { x: X, y: Y, z: Z } = V.size;
const typeAt = (x, y, z) => {
  if (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) return "air";
  const ch = V.blockLayersBottomToTop[y]?.[z]?.[x];
  return !ch || ch === " " ? "air" : V.key[ch].typeId.replace("minecraft:", "");
};
const PASS = /^(air|[a-z_]*carpet|[a-z_]*torch|[a-z_]*button|[a-z_]*pressure_plate|lever|[a-z_]*sign|[a-z_]*banner|short_grass|tall_grass|fern|[a-z_]*flower|poppy|dandelion|vine|ladder|snow_layer|redstone_wire|tripwire|[a-z_]*_door)$/;
const DOOR = /_door$/;
const CLIMB = /(_stairs|ladder|_slab)$/;
const LADDER = (x, y, z) => /ladder|vine/.test(typeAt(x, y, z));
const NOTABLE = /^(chest|trapped_chest|barrel|bed|[a-z_]*_bed|bookshelf|chiseled_bookshelf|lectern|cauldron|brewing_stand|anvil|crafting_table|furnace|enchanting_table|flower_pot|[a-z_]*_skull|[a-z_]*_head|jukebox|cobweb|web|lantern|soul_lantern|bell|cartography_table|loom)$/;
const free = (x, y, z) => PASS.test(typeAt(x, y, z));
const solid = (t) => t !== "air" && !PASS.test(t) || t.endsWith("_slab") || t.endsWith("_stairs");
const stand = (x, y, z) => free(x, y, z) && free(x, y + 1, z) && solid(typeAt(x, y - 1, z)) && !DOOR.test(typeAt(x, y - 1, z));

// standing cells per height
const cells = new Map(); // "x,y,z" -> {room}
const perY = new Map();
for (let y = 1; y < Y - 1; y++)
  for (let z = 0; z < Z; z++)
    for (let x = 0; x < X; x++)
      if (stand(x, y, z)) { cells.set(`${x},${y},${z}`, {}); perY.set(y, (perY.get(y) ?? 0) + 1); }
// floors: heights where you can stand on at least 15 % of the busiest height's area; a floor takes
// the cells 1 below / above it (steps, slabs, carpets)
const maxN = Math.max(...perY.values());
const floorYs = [...perY].filter(([, n]) => n >= 0.15 * maxN).sort((a, b) => a[0] - b[0]);
const floors = [];
for (const [y, n] of floorYs) {
  const last = floors.at(-1);
  if (last && y - last.y <= 2) { if (n > last.n) Object.assign(last, { y, n }); } else floors.push({ y, n });
}
const floorOf = (y) => { const i = floors.findIndex((f) => Math.abs(y - f.y) <= 1); return i; };
// rooms: per floor, cells split by wall gaps. A gap cell lies between two wall ends on one line
// (the gap at most 5 wide) and those walls are thin (open on both sides), so it is a doorway or an
// arch in a wall - not a corridor between two long walls. Rooms are the cells joined without
// crossing a gap; every gap is an opening between the rooms on its two sides.
const rooms = [];
const outside = (x, z) => x <= 1 || z <= 1 || x >= X - 2 || z >= Z - 2;
const fcell = new Map(); // floor index -> Map("x,z" -> {y, room, gap})
for (const [k] of cells) {
  const [x, y, z] = k.split(",").map(Number), f = floorOf(y);
  if (f < 0) continue;
  if (!fcell.has(f)) fcell.set(f, new Map());
  const m = fcell.get(f), o = m.get(`${x},${z}`);
  if (!o || Math.abs(y - floors[f].y) < Math.abs(o.y - floors[f].y)) m.set(`${x},${z}`, { y, room: undefined });
}
const newRoom = (f, extra = {}) => { const r = { id: rooms.length, floor: f, cells: [], notable: new Map(), doors: new Set(), stairs: new Set(), out: false, ...extra }; rooms.push(r); return r; };
const doors = [];
for (const [f, m] of fcell) {
  const fy = floors[f].y;
  const wall = (x, z) => !m.has(`${x},${z}`) && x >= 0 && z >= 0 && x < X && z < Z && solid(typeAt(x, fy, z)) && solid(typeAt(x, fy + 1, z));
  const open = (x, z) => m.has(`${x},${z}`);
  const thinZ = (x, z) => (open(x, z - 1) || open(x, z - 2)) && (open(x, z + 1) || open(x, z + 2));
  const thinX = (x, z) => (open(x - 1, z) || open(x - 2, z)) && (open(x + 1, z) || open(x + 2, z));
  const isGap = (x, z) => {
    for (const [dx, dz, thin] of [[1, 0, thinZ], [0, 1, thinX]]) {
      let a = 0, b = 0;
      for (let t = 1; t <= 5 && !a; t++) { if (wall(x - dx * t, z - dz * t)) a = t; else if (!open(x - dx * t, z - dz * t)) break; }
      for (let t = 1; t <= 5 && !b; t++) { if (wall(x + dx * t, z + dz * t)) b = t; else if (!open(x + dx * t, z + dz * t)) break; }
      if (a && b && a + b - 1 <= 5 && thin(x - dx * a, z - dz * a) && thin(x + dx * b, z + dz * b)) return dx ? "x" : "z";
    }
    return null;
  };
  for (const [k, c] of m) { const [x, z] = k.split(",").map(Number); c.gap = isGap(x, z) ?? (DOOR.test(typeAt(x, c.y, z)) ? "door" : null); }
  // rooms: flood over non-gap cells
  for (const [k, c] of m) {
    if (c.room !== undefined || c.gap) continue;
    const r = newRoom(f);
    const q = [k];
    c.room = r.id;
    for (let h = 0; h < q.length; h++) {
      const [x, z] = q[h].split(",").map(Number);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = `${x + dx},${z + dz}`, n = m.get(nk);
        if (!n || n.room !== undefined || n.gap || Math.abs(n.y - m.get(q[h]).y) > 1) continue;
        n.room = r.id;
        q.push(nk);
      }
    }
    if (r.id >= 0 && q.length < 9) r.small = true;
  }
  // openings: connected gap cells; the rooms they touch
  for (const [k, c] of m) {
    if (!c.gap || c.opening !== undefined) continue;
    const d = { x: 0, y: c.y, z: 0, cells: [], rooms: new Set(), door: false };
    const q = [k];
    c.opening = doors.length;
    for (let h = 0; h < q.length; h++) {
      const [x, z] = q[h].split(",").map(Number), cc = m.get(q[h]);
      d.cells.push([x, cc.y, z]);
      if (DOOR.test(typeAt(x, cc.y, z))) d.door = true;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = `${x + dx},${z + dz}`, n = m.get(nk);
        if (!n) continue;
        if (n.gap && n.opening === undefined) { n.opening = doors.length; q.push(nk); }
        else if (!n.gap && n.room !== undefined) d.rooms.add(n.room);
      }
    }
    const xs = d.cells.map((c) => c[0]), zs = d.cells.map((c) => c[2]);
    d.box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
    d.width = Math.max(d.box[2] - d.box[0], d.box[3] - d.box[1]) + 1;
    [d.x, , d.z] = d.cells[Math.floor(d.cells.length / 2)];
    d.rooms = [...d.rooms];
    d.jump = d.y > floors[f].y && !/stairs|slab|carpet/.test(typeAt(d.x, d.y - 1, d.z)); // a hole one block up: players jump through
    doors.push(d);
    for (const r of d.rooms) rooms[r].doors.add(doors.length - 1);
  }
  for (const [k, c] of m) {
    if (c.room === undefined) continue;
    const [x, z] = k.split(",").map(Number), r = rooms[c.room];
    r.cells.push([x, c.y, z]);
    if (outside(x, z)) r.out = true;
    cells.get(`${x},${c.y},${z}`).room = c.room;
    for (const [dx, dy, dz] of [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0], [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1]]) {
      const t = typeAt(x + dx, c.y + dy, z + dz);
      if (NOTABLE.test(t)) r.notable.set(t, (r.notable.get(t) ?? 0) + 1);
    }
  }
}
/*
  // openings: neighbouring cells of two different rooms; grouped into one opening per wall gap
  const pairs = new Map(); // "a-b" -> cells
  for (const [k, c] of m) {
    const [x, z] = k.split(",").map(Number);
    for (const [dx, dz] of [[1, 0], [0, 1]]) {
      const n = m.get(`${x + dx},${z + dz}`);
      if (!n || n.room === c.room) continue;
      const key = [c.room, n.room].sort((a, b) => a - b).join("-");
      if (!pairs.has(key)) pairs.set(key, []);
      pairs.get(key).push({ x, z, y: c.y, ax: dx ? "x" : "z" });
    }
  }
  for (const [key, list] of pairs) {
    const [a, b] = key.split("-").map(Number);
    const xs = list.map((p) => p.x), zs = list.map((p) => p.z);
    const along = list[0].ax === "x" ? "z" : "x"; // the opening runs across the step direction
    const w = along === "z" ? Math.max(...zs) - Math.min(...zs) + 1 : Math.max(...xs) - Math.min(...xs) + 1;
    const mid = list[Math.floor(list.length / 2)];
    const d = { rooms: [a, b], x: mid.x, y: mid.y, z: mid.z, width: w, across: list[0].ax, door: list.some((p) => DOOR.test(typeAt(p.x, p.y, p.z)) || DOOR.test(typeAt(p.x + (p.ax === "x" ? 1 : 0), p.y, p.z + (p.ax === "z" ? 1 : 0)))),
      box: list[0].ax === "x" ? [Math.min(...xs) + 1, Math.min(...zs), Math.min(...xs) + 1, Math.max(...zs)] : [Math.min(...xs), Math.min(...zs) + 1, Math.max(...xs), Math.min(...zs) + 1] };
    doors.push(d);
    rooms[a].doors.add(doors.length - 1);
    rooms[b].doors.add(doors.length - 1);
  }
}
*/
const floorsY = floors.map((f) => f.y);
// stairs: from each room, walk over standing cells that belong to no room (stairs, ladders,
// landings) until a room of another floor is reached
for (const r of rooms) {
  if (r.small) continue;
  const seen = new Set(), q = [];
  for (const [x, y, z] of r.cells) { const k = `${x},${y},${z}`; seen.add(k); q.push([x, y, z]); }
  for (let h = 0; h < q.length && h < 4000; h++) {
    const [x, y, z] = q[h];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]])
      for (const dy of [-1, 0, 1]) {
        if (!dx && !dz && !dy) continue;
        if (!dx && !dz && !LADDER(x, y + Math.max(dy, 0), z)) continue; // straight up/down only on ladders
        const k = `${x + dx},${y + dy},${z + dz}`, n = cells.get(k);
        if (!n || seen.has(k)) continue;
        seen.add(k);
        if (n.room !== undefined) {
          const o = rooms[n.room];
          if (o.floor !== r.floor && !o.small) { r.stairs.add(o.id); o.stairs.add(r.id); }
          continue;
        }
        q.push([x + dx, y + dy, z + dz]);
      }
  }
}

const bb = (r) => {
  const xs = r.cells.map((c) => c[0]), zs = r.cells.map((c) => c[2]), ys = r.cells.map((c) => c[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), y: Math.min(...ys) };
};
const big = rooms.filter((r) => { if (r.cells.length < 9 || r.small) return false; const b = bb(r); return b.x1 > b.x0 && b.z1 > b.z0; });
const name = (r) => (r.id < 26 ? String.fromCharCode(65 + r.id) : `R${r.id}`);
const mid = (r) => {
  const b = bb(r), cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
  return r.cells.reduce((best, c) => (Math.hypot(c[0] - cx, c[2] - cz) < Math.hypot(best[0] - cx, best[2] - cz) ? c : best));
};

const planIdx = opt.indexOf("--plan");
if (planIdx >= 0) {
  const f = Number(opt[planIdx + 1]), fy = floors[f].y;
  for (let z = 0; z < Z; z++) {
    let row = "";
    for (let x = 0; x < X; x++) {
      let ch = " ";
      for (const y of [fy, fy + 1, fy - 1]) {
        const c = cells.get(`${x},${y},${z}`);
        if (DOOR.test(typeAt(x, y, z))) { ch = "D"; break; }
        if (c?.room !== undefined && rooms[c.room].floor === f) { const r = rooms[c.room]; ch = r.small ? "," : r.out ? "o" : name(r).slice(-1); break; }
      }
      if (ch === " " && typeAt(x, fy, z) !== "air") ch = CLIMB.test(typeAt(x, fy, z)) ? "S" : "#";
      row += ch;
    }
    console.log(row.trimEnd());
  }
  process.exit(0);
}

console.log(`PREFAB ${file.replace(/.*\//, "").replace(/\.json$/, "")}  size ${X} x ${Y} x ${Z} (dx, dy, dz)  ${Object.keys(V.key).length} block types`);
console.log(`floors (dy of the floor you stand on): ${floorsY.map((y, i) => `${i}: dy ${y}`).join(", ")}`);
const ent = doors.filter((d) => d.rooms.some((r) => rooms[r].out) && d.rooms.some((r) => !rooms[r].out && !rooms[r].small) && (d.width >= 2 || d.door));
console.log(`entrances (openings to the outside, dx dy dz, width): ${ent.map((d) => `${d.x} ${d.y} ${d.z} w${d.width}${d.door ? " door" : ""}`).join("; ") || "none"}`);
console.log("rooms (name floor: cells, middle spot dx dy dz, box dx0..dx1 / dz0..dz1; openings → room [width]; stairs to; inside):");
for (const r of big.sort((a, b) => a.floor - b.floor || a.id - b.id)) {
  if (r.out) continue;
  const b = bb(r), m = mid(r);
  const ds = [...r.doors].filter((i) => doors[i].rooms.length >= 2).map((i) => { const d = doors[i]; const os = d.rooms.filter((x) => x !== r.id).map((x) => rooms[x]).map((o) => (o.out ? "outside" : o.small ? "nook" : name(o))); return `${d.box[0]} ${d.y} ${d.box[1]}..${d.box[2]} ${d.box[3]}→${[...new Set(os)].join("/") || "?"} [${d.width}${d.door ? " door" : ""}${d.jump ? " jump" : ""}]`; });
  const st = [...r.stairs].map((o) => rooms[o]).filter((o) => !o.small && !o.out).map(name);
  const inside = [...r.notable].map(([t, n]) => (n > 1 ? `${t} x${n}` : t)).join(", ");
  console.log(`  ${name(r)} ${r.floor}: ${r.cells.length}, middle ${m.join(" ")}, box ${b.x0}..${b.x1} / ${b.z0}..${b.z1}; ${ds.join(", ") || "no openings"}${st.length ? `; stairs to ${[...new Set(st)].join(",")}` : ""}${inside ? `; ${inside}` : ""}`);
}
