#!/usr/bin/env python3
"""stallrun.py <idle sec> <total sec> cmd...  - runs cmd, passes its output through; kills it when it prints nothing
for <idle> s (a stuck playthrough: e.g. a fight that never ends) or runs longer than <total> s. Exit 124 then."""
import os, selectors, signal, subprocess, sys, time
idle, total, cmd = float(sys.argv[1]), float(sys.argv[2]), sys.argv[3:]
p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
sel = selectors.DefaultSelector(); sel.register(p.stdout, selectors.EVENT_READ)
t0 = last = time.time(); lastline = b""; buf = b""; npass = nfail = 0
while True:
    if sel.select(timeout=5):
        d = os.read(p.stdout.fileno(), 65536)
        if not d: break
        sys.stdout.buffer.write(d); sys.stdout.flush(); last = time.time(); npass += d.count(b"PASS step is"); nfail += d.count(b"FAIL expected step")
        buf = (buf + d)[-4000:]; ls = [l for l in buf.split(b"\n") if l.strip()]; lastline = ls[-1] if ls else lastline
    now = time.time()
    if now - last > idle or now - t0 > total:
        why = f"no output for {int(now - last)} s" if now - last > idle else f"over {int(total)} s"
        os.killpg(p.pid, signal.SIGKILL); p.wait()
        print(f"\nSTALL: playthrough killed ({why}); last line: {lastline.decode(errors='replace')[:200]}", flush=True)
        print(f"playthrough: {npass} passed, {nfail + 1} failed (stalled; the +1 is the stall)"); sys.exit(124)
sys.exit(p.wait())
