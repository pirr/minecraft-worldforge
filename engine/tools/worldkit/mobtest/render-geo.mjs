// A tiny software render of a Bedrock .geo.json (cubes, bone rotations, per-face uv swatch colour) to PNG,
// to look at a model without the game. Blockbench convention: Euler(-x, -y, z) in ZYX order, front = -z.
//   node render-geo.mjs <geo.json> <texture.png> <out.png> [yawDeg=35] [pitchDeg=20] [size=512]
import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";

const [geoF, texF, outF, yawA = "35", pitchA = "20", sizeA = "512"] = process.argv.slice(2);
const geo = JSON.parse(readFileSync(geoF, "utf8"))["minecraft:geometry"][0];
// read the texture (8-bit RGBA, no interlace)
function readPng(buf) {
  let o = 8, w, h, idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), t = buf.toString("ascii", o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (t === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); }
    if (t === "IDAT") idat.push(d);
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), px = Buffer.alloc(w * h * 4), bpp = 4;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (w * 4 + 1)], line = raw.subarray(y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1));
    for (let x = 0; x < w * 4; x++) {
      const a = x >= bpp ? px[y * w * 4 + x - bpp] : 0, b = y ? px[(y - 1) * w * 4 + x] : 0, c = x >= bpp && y ? px[(y - 1) * w * 4 + x - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[y * w * 4 + x] = (line[x] + pred) & 255;
    }
  }
  return { w, h, at: (x, y) => [...px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)] };
}
const tex = readPng(readFileSync(texF));
const rad = (d) => (d * Math.PI) / 180;
const rot = ([x, y, z], [rx, ry, rz]) => { // three.js Euler(-rx, -ry, rz, 'ZYX'): apply X, then Y, then Z
  const ax = rad(-rx), ay = rad(-ry), az = rad(rz);
  let [a, b, c] = [x, y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
  [a, c] = [a * Math.cos(ay) + c * Math.sin(ay), -a * Math.sin(ay) + c * Math.cos(ay)];
  [a, b] = [a * Math.cos(az) - b * Math.sin(az), a * Math.sin(az) + b * Math.cos(az)];
  return [a, b, c];
};
const byName = Object.fromEntries(geo.bones.map((b) => [b.name, b]));
const chain = (b) => (b ? [...chain(byName[b.parent]), b] : []);
const xform = (p, bone) => { // innermost bone first
  let q = p;
  for (const b of chain(bone).reverse()) if (b.rotation) { const pv = b.pivot ?? [0, 0, 0]; q = rot(q.map((v, i) => v - pv[i]), b.rotation).map((v, i) => v + pv[i]); }
  return q;
};
const faces = [];
const FACE = { north: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], south: [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]], west: [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]], east: [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]], up: [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], down: [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]] };
const SHADE = { up: 1, north: 0.85, south: 0.7, east: 0.75, west: 0.8, down: 0.5 };
for (const b of geo.bones)
  for (const c of b.cubes ?? []) {
    for (const [fn, quad] of Object.entries(FACE)) {
      const uv = c.uv?.[fn]?.uv ?? [0, 0], col = tex.at(Math.min(tex.w - 1, uv[0] + 1), Math.min(tex.h - 1, uv[1] + 1));
      let pts = quad.map((k) => k.map((v, i) => c.origin[i] + v * c.size[i]));
      if (c.rotation) { const pv = c.pivot ?? [0, 0, 0]; pts = pts.map((p) => rot(p.map((v, i) => v - pv[i]), c.rotation).map((v, i) => v + pv[i])); }
      faces.push({ pts: pts.map((p) => xform(p, b)), col, shade: SHADE[fn] });
    }
  }
// camera: turn the model by yaw around y, tilt by pitch, look from -z (the front) and a bit from the left
const yaw = rad(+yawA), pitch = rad(+pitchA), S = +sizeA;
const cam = ([x, y, z]) => {
  let [a, c] = [x * Math.cos(yaw) - z * Math.sin(yaw), x * Math.sin(yaw) + z * Math.cos(yaw)];
  const b = y * Math.cos(pitch) + c * Math.sin(pitch); c = -y * Math.sin(pitch) + c * Math.cos(pitch);
  return [a, b, c]; // c: depth, bigger = farther from a viewer at -z
};
const P = faces.map((f) => ({ ...f, q: f.pts.map(cam) }));
const all = P.flatMap((f) => f.q), mnx = Math.min(...all.map((p) => p[0])), mxx = Math.max(...all.map((p) => p[0])), mny = Math.min(...all.map((p) => p[1])), mxy = Math.max(...all.map((p) => p[1]));
const sc = (S * 0.9) / Math.max(mxx - mnx, mxy - mny), ox = S / 2 - ((mnx + mxx) / 2) * sc, oy = S / 2 + ((mny + mxy) / 2) * sc;
const img = Buffer.alloc(S * S * 4), zb = new Float32Array(S * S).fill(Infinity);
for (let i = 0; i < S * S; i++) img.set([225, 232, 240, 255], i * 4);
for (const f of P) { // z-buffered triangles
  const v = f.q.map(([x, y, z]) => [x * sc + ox, -y * sc + oy, z]);
  for (const [A, B, C] of [[v[0], v[1], v[2]], [v[0], v[2], v[3]]]) {
    const x0 = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), x1 = Math.min(S - 1, Math.ceil(Math.max(A[0], B[0], C[0])));
    const y0 = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), y1 = Math.min(S - 1, Math.ceil(Math.max(A[1], B[1], C[1])));
    const d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
    if (Math.abs(d) < 1e-9) continue;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const l1 = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / d, l2 = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / d, l3 = 1 - l1 - l2;
        if (l1 < 0 || l2 < 0 || l3 < 0) continue;
        const z = l1 * A[2] + l2 * B[2] + l3 * C[2];
        if (z >= zb[y * S + x]) continue;
        zb[y * S + x] = z;
        img.set([f.col[0] * f.shade, f.col[1] * f.shade, f.col[2] * f.shade, 255].map(Math.round), (y * S + x) * 4);
      }
  }
}
// write PNG
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
const raw = Buffer.alloc((S * 4 + 1) * S);
for (let y = 0; y < S; y++) img.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
writeFileSync(outF, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
console.log(`${outF}: ${faces.length} faces`);
