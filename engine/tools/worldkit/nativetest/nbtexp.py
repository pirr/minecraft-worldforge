#!/usr/bin/env python3
"""Turn on experiments in a Bedrock level.dat (8-byte header + little-endian NBT): nbtexp.py <level.dat> gametest [...]
The Beta APIs toggle is the "gametest" experiment; @minecraft/server-gametest needs it."""
import struct, sys
def rd(b, i, t):
    if t == 1: return b[i], i + 1
    if t == 2: return struct.unpack_from("<h", b, i)[0], i + 2
    if t == 3: return struct.unpack_from("<i", b, i)[0], i + 4
    if t == 4: return struct.unpack_from("<q", b, i)[0], i + 8
    if t == 5: return struct.unpack_from("<f", b, i)[0], i + 4
    if t == 6: return struct.unpack_from("<d", b, i)[0], i + 8
    if t in (7, 11, 12):
        n = struct.unpack_from("<i", b, i)[0]; i += 4; w = {7: 1, 11: 4, 12: 8}[t]; return b[i:i + n * w], i + n * w
    if t == 8:
        n = struct.unpack_from("<H", b, i)[0]; i += 2; return b[i:i + n].decode("utf8", "surrogateescape"), i + n
    if t == 9:
        et = b[i]; n = struct.unpack_from("<i", b, i + 1)[0]; i += 5; out = []
        for _ in range(n): v, i = rd(b, i, et); out.append(v)
        return (et, out), i
    if t == 10:
        d = {}
        while True:
            et = b[i]; i += 1
            if et == 0: return d, i
            n = struct.unpack_from("<H", b, i)[0]; i += 2; k = b[i:i + n].decode("utf8", "surrogateescape"); i += n
            v, i = rd(b, i, et); d[k] = (et, v)
    raise ValueError(t)
def wr(t, v):
    if t == 1: return bytes([v & 255])
    if t == 2: return struct.pack("<h", v)
    if t == 3: return struct.pack("<i", v)
    if t == 4: return struct.pack("<q", v)
    if t == 5: return struct.pack("<f", v)
    if t == 6: return struct.pack("<d", v)
    if t in (7, 11, 12): return struct.pack("<i", len(v) // {7: 1, 11: 4, 12: 8}[t]) + v
    if t == 8: e = v.encode("utf8", "surrogateescape"); return struct.pack("<H", len(e)) + e
    if t == 9: et, xs = v; return bytes([et]) + struct.pack("<i", len(xs)) + b"".join(wr(et, x) for x in xs)
    if t == 10:
        o = b""
        for k, (et, x) in v.items(): e = k.encode("utf8", "surrogateescape"); o += bytes([et]) + struct.pack("<H", len(e)) + e + wr(et, x)
        return o + b"\0"
p, names = sys.argv[1], sys.argv[2:]
b = open(p, "rb").read(); ver = struct.unpack_from("<i", b, 0)[0]
assert b[8] == 10; n = struct.unpack_from("<H", b, 9)[0]; root, _ = rd(b, 11 + n, 10)
ex = root.setdefault("experiments", (10, {}))[1]
for k in names + ["experiments_ever_used", "saved_with_toggled_experiments"]: ex[k] = (1, 1)
body = bytes([10]) + struct.pack("<H", n) + b[11:11 + n] + wr(10, root)
open(p, "wb").write(struct.pack("<ii", ver, len(body)) + body)
print("experiments:", {k: v[1] for k, v in ex.items()})
