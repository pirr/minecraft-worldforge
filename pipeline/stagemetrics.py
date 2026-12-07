#!/usr/bin/env python3
"""metrics.json for a staged (v7b) run: wall minutes, tool calls, agents, attempts per stage, peak context (from events.jsonl + sessions)."""
import glob, json, os, sys
R = sys.argv[1].rstrip("/")
ev = [json.loads(l) for l in open(R + "/events.jsonl")] if os.path.exists(R + "/events.jsonl") else []
calls = 0; out_tok = 0; peak = 0
for f in glob.glob(R + "/stages/*/session/*.jsonl") + glob.glob(R + "/planner/session/*.jsonl"):
    for l in open(f, errors="replace"):
        try: m = json.loads(l).get("message") or {}
        except ValueError: continue
        if m.get("role") != "assistant": continue
        calls += sum(1 for c in m.get("content") or [] if c.get("type") == "toolCall")
        u = m.get("usage") or {}; out_tok += u.get("output", 0); peak = max(peak, (u.get("input") or 0) + (u.get("cacheRead") or 0))
stages = {}
for e in ev:
    if e.get("event") == "gate": stages.setdefault(e["stage"], []).append(e["ok"])
ws = int(open(R + "/wall-seconds.txt").read()) if os.path.exists(R + "/wall-seconds.txt") else None
print(json.dumps({"wall_min": round(ws / 60, 1) if ws else None, "tool_calls": calls, "out_tokens": out_tok, "ctx_peak": peak,
                  "agents": sum(1 for e in ev if e.get("event") == "agent end"), "stages": {k: f"{sum(v)}/{len(v)}" for k, v in stages.items()},
                  "stopped_at": next((e.get("stage") for e in ev if e.get("event") == "STOP"), None),
                  "final_verify": next((e.get("ok") for e in ev if e.get("event") == "final verify"), None)}, indent=1))
