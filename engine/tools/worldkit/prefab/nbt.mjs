// A small NBT reader: Java files are big-endian (usually gzip), Bedrock .mcstructure is little-endian.
//   readNbt(buffer, { little }) -> { name, value }   (gzip is detected and unpacked)
// byteBool: byte tags as booleans (Bedrock block states). Values: compounds -> objects, lists -> arrays, long -> BigInt, long arrays -> BigInt64Array-like arrays.
import { gunzipSync, inflateSync } from "node:zlib";

export function readNbt(buf, { little = false, byteBool = false } = {}) {
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
  else if (buf[0] === 0x78) try { buf = inflateSync(buf); } catch {}
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let o = 0;
  const u8 = () => dv.getUint8(o++);
  const i8 = () => dv.getInt8(o++);
  const i16 = () => { const v = dv.getInt16(o, little); o += 2; return v; };
  const u16 = () => { const v = dv.getUint16(o, little); o += 2; return v; };
  const i32 = () => { const v = dv.getInt32(o, little); o += 4; return v; };
  const i64 = () => { const v = dv.getBigInt64(o, little); o += 8; return v; };
  const f32 = () => { const v = dv.getFloat32(o, little); o += 4; return v; };
  const f64 = () => { const v = dv.getFloat64(o, little); o += 8; return v; };
  const str = () => { const n = u16(); const s = buf.toString("utf8", o, o + n); o += n; return s; };
  const payload = (t) => {
    switch (t) {
      case 1: return byteBool ? i8() !== 0 : i8(); // Bedrock block states keep booleans as bytes
      case 2: return i16();
      case 3: return i32();
      case 4: return i64();
      case 5: return f32();
      case 6: return f64();
      case 7: { const n = i32(); const a = buf.subarray(o, o + n); o += n; return Int8Array.from(a, (b) => (b << 24) >> 24); }
      case 8: return str();
      case 9: { const et = u8(); const n = i32(); const a = []; for (let i = 0; i < n; i++) a.push(payload(et)); return a; }
      case 10: {
        const c = {};
        for (;;) {
          const tt = u8();
          if (tt === 0) return c;
          const k = str();
          c[k] = payload(tt);
        }
      }
      case 11: { const n = i32(); const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = i32(); return a; }
      case 12: { const n = i32(); const a = new Array(n); for (let i = 0; i < n; i++) a[i] = i64(); return a; }
      default: throw new Error(`NBT: unknown tag ${t} at ${o}`);
    }
  };
  const t = u8();
  if (t !== 10) throw new Error(`NBT: root tag ${t}, want a compound`);
  const name = str();
  return { name, value: payload(10) };
}
