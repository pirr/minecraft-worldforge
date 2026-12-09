#!/usr/bin/env python3
"""Stage replay bench, the helper of pipeline/replay.sh (stability plan, phase 0: the main metric for changes).
  replay.py labels  <run dir>                          the run's stage labels in build order (and which have a saved state)
  replay.py restore <run dir> <label> <slot>           put the state BEFORE <label> into the slot's pack
  replay.py summary <out dir>                          summary.json + a table over the repeats r1..rK
The state before a stage is the snapshot the staged builder saved after the stage before it (stages/<prev>-final-<file>.js and,
since 2026-12-09, stages/<prev>-final-play/). The pack's other files (dialogue, entities, prefabs) come from the run's world.tar.gz
when there is one; older runs did not save tools/play per stage - then the fragments of the steps before <label> are taken from
world.tar.gz (the final ones) and the replay says so."""
import glob, json, os, re, shutil, subprocess, sys

CONTENT = re.compile(r"(map|structures|story|mechanics|quests)\.js$|(step|site)_\w+\.js$")


def plan_labels(run):
    """The stage labels of a staged build, in order (as staged.py main() runs them)."""
    plan = json.load(open(f"{run}/plan.json"))
    st = f"{run}/stages"
    split = any(re.match(r"site-\w+-final-", f) for f in os.listdir(st)) if os.path.isdir(st) else False
    sites = [k for k in plan.get("sites", {}) if k != "camp"]
    build = [f"site-{s}" for s in sites] + ["quests"] if split else ["structures"]
    steps = [f"step{k:02d}-{s['id']}" for k, s in enumerate(plan["steps"])]
    return ["map"] + build + ["story"] + steps + ["fights", "texts"], split


def saved(run, label):
    return sorted(f for f in os.listdir(f"{run}/stages") if f.startswith(f"{label}-final-") and f.endswith(".js")) if os.path.isdir(f"{run}/stages") else []


def labels(run):
    ls, split = plan_labels(run)
    for l in ls:
        n = len(saved(run, l)); tried = len(glob.glob(f"{run}/stages/{l}-[0-9]*"))
        print(f"{l:32} {'state saved' if n else '-':12} {tried} attempt(s)")
    print(f"(split structures: {split})")


def restore(run, label, slot):
    ls, _ = plan_labels(run)
    if label not in ls: sys.exit(f"replay: no stage {label} in this run (stages: {', '.join(ls)})")
    meta = json.load(open(f"{run}/run-info.json")) if os.path.exists(f"{run}/run-info.json") else {}
    wid = meta.get("id") or re.sub(r"^.*-world-([a-z0-9]+).*$", r"\1", os.path.basename(run))
    pack = f"{slot}/addon/{wid}_bp"; sc = f"{pack}/scripts"
    notes = []
    # the pack's assets from the finished world (scripts are replaced below)
    tar = f"{run}/world.tar.gz"
    if os.path.exists(tar):
        tmp = f"{slot}/.replay-world"; shutil.rmtree(tmp, ignore_errors=True); os.makedirs(tmp)
        subprocess.run(["tar", "-xzf", tar, "-C", tmp, f"addon/{wid}_bp", "tools/play"], stderr=subprocess.DEVNULL)
        if os.path.isdir(f"{tmp}/addon/{wid}_bp"):
            for d, _, fs in os.walk(f"{tmp}/addon/{wid}_bp"):
                rel = os.path.relpath(d, f"{tmp}/addon/{wid}_bp")
                if rel == "scripts" or rel.startswith("scripts/"): continue
                os.makedirs(f"{pack}/{rel}", exist_ok=True)
                for f in fs: shutil.copy(f"{d}/{f}", f"{pack}/{rel}/{f}")
    # the scripts: the last stage before <label> with a saved state; the template's content files stay for the first stage
    k = ls.index(label); prev = next((l for l in reversed(ls[:k]) if saved(run, l)), None)
    if k > 0 and prev is None: sys.exit(f"replay: no saved state of any stage before {label}")
    if prev and ls.index(prev) != k - 1: notes.append(f"the stage right before {label} ({ls[k - 1]}) saved no state - starting from {prev}'s")
    if prev:
        for f in os.listdir(sc):
            if CONTENT.search(f) and f not in ("map.js", "structures.js", "story.js", "mechanics.js"): os.remove(f"{sc}/{f}")
        for f in saved(run, prev): shutil.copy(f"{run}/stages/{f}", f"{sc}/{f[len(prev) + 7:]}")
    # the playthrough fragments of the steps before <label>
    play = f"{slot}/tools/play"; shutil.rmtree(play, ignore_errors=True); os.makedirs(play)
    if prev and os.path.isdir(f"{run}/stages/{prev}-final-play"):
        for f in os.listdir(f"{run}/stages/{prev}-final-play"): shutil.copy(f"{run}/stages/{prev}-final-play/{f}", f"{play}/{f}")
    elif label.startswith(("step", "fights")) and os.path.isdir(f"{slot}/.replay-world/tools/play"):
        n = int(label[4:6]) if label.startswith("step") else 99
        got = [f for f in sorted(os.listdir(f"{slot}/.replay-world/tools/play")) if re.match(r"\d\d_", f) and int(f[:2]) < n]
        for f in got: shutil.copy(f"{slot}/.replay-world/tools/play/{f}", f"{play}/{f}")
        notes.append(f"this run saved no playthrough fragments per stage: {len(got)} taken from the finished world (world.tar.gz)")
    elif label.startswith(("step", "fights")) and not label.startswith("step00"):
        notes.append("no playthrough fragments of the earlier steps (no world.tar.gz): the step gate's playthrough will fail early")
    shutil.rmtree(f"{slot}/.replay-world", ignore_errors=True)
    print(json.dumps({"label": label, "from": prev or "template", "notes": notes}, ensure_ascii=False))


def summary(out):
    meta = json.load(open(f"{out}/replay.json"))
    label = meta["label"]; rows = []
    for r in sorted(glob.glob(f"{out}/r[0-9]*"), key=lambda p: int(re.sub(r"\D", "", os.path.basename(p)))):
        ev = [json.loads(l) for l in open(f"{r}/events.jsonl")] if os.path.exists(f"{r}/events.jsonl") else []
        gates = [e for e in ev if e.get("event") == "gate" and e.get("stage") == label]
        ok = next((g["attempt"] for g in gates if g.get("ok")), None)
        stop = next((e.get("event") for e in ev if e.get("event") in ("same fails again: stop", "TOTAL TIME CAP")), None)
        last = gates[-1].get("fails", []) if gates and not ok else []
        wall = open(f"{r}/wall-seconds.txt").read().strip() if os.path.exists(f"{r}/wall-seconds.txt") else ""
        rows.append({"repeat": os.path.basename(r), "pass": ok is not None, "pass_attempt": ok, "attempts": len(gates),
                     "stopped": stop, "minutes": round(int(wall) / 60, 1) if wall.isdigit() else None, "last_fails": last[:4]})
    n = len(rows); p = sum(r["pass"] for r in rows)
    res = {**meta, "repeats": n, "passed": p, "pass_rate": round(p / n, 2) if n else None,
           "pass_first_attempt": sum(r["pass_attempt"] == 1 for r in rows),
           "gate_attempts": sum(r["attempts"] for r in rows),
           "gate_attempt_pass_rate": round(p / max(1, sum(r["attempts"] for r in rows)), 2),
           "median_minutes": sorted(r["minutes"] for r in rows if r["minutes"] is not None)[n // 2] if any(r["minutes"] is not None for r in rows) else None,
           "rows": rows}
    json.dump(res, open(f"{out}/summary.json", "w"), ensure_ascii=False, indent=1)
    print(f"stage {label} of {meta['run']} ({meta['code']}, engine {meta['engine']}, model {meta['model']}): "
          f"{p}/{n} passed, {res['pass_first_attempt']} on the first attempt, gate pass per attempt {res['gate_attempt_pass_rate']}")
    for r in rows:
        print(f"  {r['repeat']:4} {'PASS' if r['pass'] else 'fail':4} attempts {r['attempts']}  {r['minutes']} min"
              + (f"  {r['stopped']}" if r['stopped'] else "") + (f"  first fail: {r['last_fails'][0][:140]}" if r['last_fails'] else ""))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "labels": labels(sys.argv[2].rstrip("/"))
    elif cmd == "restore": restore(sys.argv[2].rstrip("/"), sys.argv[3], sys.argv[4])
    elif cmd == "summary": summary(sys.argv[2].rstrip("/"))
    else: sys.exit(__doc__)
