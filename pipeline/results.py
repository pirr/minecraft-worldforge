#!/usr/bin/env python3
"""Results of the builds in WF_RUNS (one row per run folder).

  pipeline/results.py                       summary: per experiment, model, thinking and builder
  pipeline/results.py --exp NAME            ... of one experiment only
  pipeline/results.py --runs                one line per run instead of the summary
  pipeline/results.py --csv FILE            write all rows as CSV
  pipeline/results.py --update docs/results.csv   add/refresh these runs in the repo's results table (other rows kept)

A run's settings come from run-info.json (written by build-world.sh: code version, experiment, model, thinking...),
its outcome from score.json and metrics.json. Runs without run-info.json (older builds) get what their files say.
"""
from __future__ import annotations

import argparse
import csv
import datetime
import json
import os
import statistics
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import wfenv  # noqa: E402

COLUMNS = ["run", "date", "harness", "code", "experiment", "provider", "model", "quant", "thinking", "builder", "review", "prompts",
           "sheet", "verdict", "wall_min", "total_min", "timeout", "tok_per_s", "turns", "ctx_peak", "selftest",
           "playthrough", "clean", "note"]
ORDER = ["PASS", "PASS-SIMPLIFIED", "PLAYABLE-UNTESTED", "BUILDS", "BROKEN", "TEMPLATE ONLY", "NOTHING", "PLAN-FAIL"]


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def text(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def parse_time(t: str) -> float | None:
    for fmt in ("%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%dT%H:%M:%SZ"):
        try:
            d = datetime.datetime.strptime(t.strip(), fmt)
            return (d if d.tzinfo else d.replace(tzinfo=datetime.timezone.utc)).timestamp()
        except ValueError:
            pass
    return None


def started(run_dir: str, info: dict) -> tuple[float | None, str]:
    """When the run began: run-info.json, launched-at.txt (UTC), else the oldest file of the folder (a run made by
    hand, e.g. a rerun of one stage, has neither)."""
    for t in (info.get("started", ""), text(os.path.join(run_dir, "launched-at.txt"))):
        ts = parse_time(t) if t else None
        if ts:
            return ts, "record"
    times = [e.stat().st_mtime for e in os.scandir(run_dir) if e.is_file() and e.name != "score.json"]
    return (min(times), "files") if times else (None, "")


def row(run_dir: str) -> dict | None:
    name = os.path.basename(run_dir)
    info, score = load(os.path.join(run_dir, "run-info.json")), load(os.path.join(run_dir, "score.json"))
    if not info and not score:
        return None
    metrics, checks = load(os.path.join(run_dir, "metrics.json")), score.get("checks", {})
    wall = text(os.path.join(run_dir, "wall-seconds.txt"))
    wall_min = round(int(wall) / 60, 1) if wall.isdigit() else metrics.get("wall_min", "")
    start, how = started(run_dir, info)
    total = ""
    if start and score:
        total = round((os.path.getmtime(os.path.join(run_dir, "score.json")) - start) / 60, 1)
    limit = info.get("build_limit_s", 5400)
    sheet = os.path.splitext(os.path.basename(info.get("sheet", "")))[0] or text(os.path.join(run_dir, "sheet-name.txt"))
    tps = metrics.get("tok_per_s")
    notes = []
    if info.get("dirty_files"):
        notes.append("uncommitted changes: " + " ".join(info["dirty_files"][:5]))
    if not score:
        notes.append("no verdict (running or stopped)")
    if total != "" and how == "files":
        notes.append("time from file dates (no start record)")
    return {
        "run": name, "date": (info.get("started") or "")[:10], "harness": "worldforge", "code": info.get("code", ""),
        "experiment": info.get("experiment", ""), "provider": info.get("provider", ""),
        "model": info.get("model_builder") or text(os.path.join(run_dir, "model.txt")).split("\n")[0],
        "quant": "", "thinking": info.get("thinking_builder", ""),
        "builder": info.get("builder") or text(os.path.join(run_dir, "variant.txt")) or "single",
        "review": "yes" if info.get("review") else "", "prompts": info.get("prompt_lang", "ru"), "sheet": sheet, "verdict": score.get("verdict", ""),
        "wall_min": wall_min, "total_min": total, "timeout": "yes" if wall.isdigit() and int(wall) >= limit else "",
        "tok_per_s": round(tps, 1) if isinstance(tps, (int, float)) else "", "turns": metrics.get("turns", ""),
        "ctx_peak": metrics.get("ctx_peak", ""), "selftest": checks.get("selftest") or "",
        "playthrough": checks.get("playthrough") or "", "clean": "yes", "note": "; ".join(notes),
    }


def runs(root: str, exp: str | None) -> list[dict]:
    out = []
    for d in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        p = os.path.join(root, d)
        if os.path.isdir(p) and "-world-" in d and not d.startswith("failed-"):
            r = row(p)
            if r and (exp is None or r["experiment"] == exp):
                out.append(r)
    return out


def summary(rows: list[dict]) -> str:
    groups = defaultdict(list)
    for r in rows:
        groups[(r["experiment"] or "-", r["model"], r["thinking"], r["builder"] + (" +review" if r["review"] else "")
                + (f" {r['prompts']}" if r.get("prompts", "ru") != "ru" else ""))].append(r)
    if not groups:
        return "no runs"
    head = f"{'experiment':<22} {'model':<28} {'thinking':<8} {'builder':<16} {'runs':>4}  verdicts" + " " * 34 + "PASS min (median)"
    lines = [head, "-" * len(head)]
    for (exp, model, think, builder), rs in sorted(groups.items()):
        c = Counter(r["verdict"] or "?" for r in rs)
        verdicts = ", ".join(f"{c[v]} {v}" for v in ORDER + sorted(set(c) - set(ORDER)) if c[v])
        mins = [r["total_min"] or r["wall_min"] for r in rs if r["verdict"] == "PASS" and (r["total_min"] or r["wall_min"])]
        med = f"{statistics.median(mins):.0f}" if mins else "-"
        lines.append(f"{exp[:22]:<22} {model[:28]:<28} {think[:8]:<8} {builder[:16]:<16} {len(rs):>4}  {verdicts:<42} {med}")
    return "\n".join(lines)


def write_csv(path: str, rows: list[dict], merge: bool) -> int:
    old, cols = [], list(COLUMNS)
    if merge and os.path.exists(path):
        with open(path, newline="", encoding="utf-8") as f:
            rd = csv.DictReader(f)
            cols = COLUMNS + [c for c in (rd.fieldnames or []) if c not in COLUMNS]
            old = list(rd)
    new = {r["run"]: r for r in rows}
    merged = [new.pop(r["run"], r) for r in old] + list(new.values())
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore", restval="")
        w.writeheader()
        w.writerows(merged)
    return len(rows)


def main():
    a = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    a.add_argument("--exp")
    a.add_argument("--runs", action="store_true", help="one line per run")
    a.add_argument("--csv", metavar="FILE")
    a.add_argument("--update", metavar="FILE")
    a.add_argument("--dir", default=wfenv.RUNS, help="run folders (default: WF_RUNS)")
    o = a.parse_args()
    rows = runs(o.dir, o.exp)
    if o.csv:
        print(f"{write_csv(o.csv, rows, False)} runs -> {o.csv}")
    if o.update:
        print(f"{write_csv(o.update, rows, True)} runs added/refreshed in {o.update}")
    if o.runs:
        for r in rows:
            print(f"{r['run']:<36} {r['experiment'][:16]:<16} {r['code'][:20]:<20} {r['model'][:24]:<24} {r['verdict']:<18} "
                  f"{r['total_min'] or r['wall_min']} min")
    elif not (o.csv or o.update):
        print(summary(rows))


if __name__ == "__main__":
    main()
