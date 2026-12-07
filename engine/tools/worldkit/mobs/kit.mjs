// Building blocks for generated mob models: a swatch texture (8x8 colour squares), cubes that use a
// swatch on every face, and a PNG writer. Models (models.mjs) are made of these.
import { deflateSync } from "node:zlib";

/** A 64x64 texture of 8x8 swatches, one per colour name; swatch(name) -> its top-left [u, v]. */
export function swatchTexture(colours) {
  const names = Object.keys(colours);
  if (names.length > 64) throw new Error("at most 64 colours");
  const swatch = (n) => {
    const i = names.indexOf(n);
    if (i < 0) throw new Error(`no colour "${n}"`);
    return [(i % 8) * 8, Math.floor(i / 8) * 8];
  };
  const pixel = (x, y) => {
    const i = Math.floor(y / 8) * 8 + Math.floor(x / 8);
    if (i >= names.length) return [0, 0, 0, 0];
    const n = ((x * 7 + y * 13) % 5) - 2; // a little noise so faces don't look flat
    return [...colours[names[i]].map((v) => Math.max(0, Math.min(255, v + n * 4))), 255];
  };
  return { width: 64, height: 64, swatch, png: () => png(64, 64, pixel) };
}

/** A cube whose six faces all show one swatch (uv 6x6 inside the 8x8 square, no bleeding). */
export const cubeOf = (swatch) => (origin, size, colour, extra = {}) => {
  const [u, v] = swatch(colour), f = { uv: [u + 1, v + 1], uv_size: [6, 6] };
  return { origin, size, uv: { north: f, south: f, east: f, west: f, up: f, down: f }, ...extra };
};

export function png(w, h, pixel) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pixel(x, y).forEach((v, k) => (raw[y * (w * 4 + 1) + 1 + x * 4 + k] = v));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Leg-walk rotations for named leg bones: pairs swing in opposite phase. */
export const walk = (front, back) => Object.fromEntries([
  ...front.map((b, i) => [b, { rotation: [`${i % 2 ? "-" : ""}math.cos(q.modified_distance_moved * 38) * 30 * q.modified_move_speed`, 0, 0] }]),
  ...back.map((b, i) => [b, { rotation: [`${i % 2 ? "" : "-"}math.cos(q.modified_distance_moved * 38) * 30 * q.modified_move_speed`, 0, 0] }]),
]);
