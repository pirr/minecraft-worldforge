#!/usr/bin/env python3
"""Metrics of one pi session: pipeline/metrics.py <session.jsonl> [exit_code] -> JSON on stdout.

time, turns, tool calls/errors, tokens, context peak, compactions, and "tries": how many times the
agent ran lint / geocheck / testserver / selftest / playthrough and when lint first passed
(passing = 0 failures, or only the allowed "under 40 minutes" failure)."""
import json, re, shlex, sys
from datetime import datetime

path = sys.argv[1]
exit_code = int(sys.argv[2]) if len(sys.argv) > 2 else None
rows = []
for l in open(path):
    try: rows.append(json.loads(l))
    except Exception: pass

ts = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
times = [ts(r["timestamp"]) for r in rows if "timestamp" in r]
calls = {}            # toolCallId -> (name, args)
m = dict(gate_nudges=0, turns=0, tool_calls=0, tool_errors=0, by_tool={}, out_tokens=0, think_chars=0, text_chars=0,
         ctx_peak=0, compactions=0, llm_s=0.0, tool_s=0.0, guard_blocks=0, stop_reasons={})
tries = {k: [] for k in ("verify", "lint", "geocheck", "testserver_start", "selftest", "playthrough", "bot_start")}
last_assistant = None
model = None

def commands(cmd):
    """The commands a bash line runs: [[word, arg, ...], ...]. Heredoc bodies, quoted text and arguments of other commands (cat, grep, sed ...) are not commands."""
    cmd = re.sub(r"<<-?\s*[\"']?(\w+)[\"']?.*?^\s*\1\s*$", " ", cmd, flags=re.S | re.M).replace("\\\n", " ").replace("\n", " ; ")
    lex = shlex.shlex(cmd, posix=True, punctuation_chars=";&|()"); lex.whitespace_split = True; lex.commenters = ""
    try: toks = list(lex)
    except ValueError: toks = cmd.replace(";", " ; ").replace("&&", " && ").replace("|", " | ").split()
    out, cur = [], []
    for t in toks + [";"]:
        if t and set(t) <= set(";&|()"): out.append(cur) if cur else None; cur = []
        else: cur.append(t)
    res = []
    for w in out:
        while w and (re.match(r"^\w+=", w[0]) or w[0] in ("timeout", "time", "nohup", "exec", "env", "bash", "sh", "source", ".", "if", "then", "do", "else", "!", "stdbuf", "setsid", "command", "{")
                     or re.match(r"^\d+[smh]?$", w[0]) or w[0].startswith("-")): w = w[1:]
        if w: res.append(w)
    return res

def kind(cmd):
    k = []
    for w in commands(cmd):
        base = w[0].rsplit("/", 1)[-1]; a = w[1:]
        if base == "node":
            if any(x.endswith("lint.mjs") for x in a): k.append("lint")
            if any(x.endswith("geocheck.mjs") for x in a): k.append("geocheck")
        elif base == "verify.sh": k.append("verify")
        elif base == "testserver.sh" and "start" in a: k.append("testserver_start")
        elif base == "dbg.sh" and "selftest" in a: k.append("selftest")
        elif base.endswith("playthrough.sh"): k.append("playthrough")
        elif base == "bot.sh" and "start" in a: k.append("bot_start")
    return k

def lint_ok(out):
    f = re.search(r"(\d+) failure\(s\)", out)
    if not f: return None
    n = int(f.group(1))
    allowed = len(re.findall(r"under 40 minutes", out))
    return n - min(allowed, 1) == 0

for r in rows:
    if r.get("type") == "compaction": m["compactions"] += 1
    if r.get("customType") == "verify-gate" or (r.get("message") or {}).get("customType") == "verify-gate": m["gate_nudges"] += 1
    if r.get("type") == "model_change": model = r.get("modelId")
    msg = r.get("message") or {}
    role = msg.get("role")
    if role == "assistant":
        m["turns"] += 1; last_assistant = msg
        u = msg.get("usage") or {}
        m["out_tokens"] += u.get("output", 0)
        m["ctx_peak"] = max(m["ctx_peak"], u.get("input", 0) + u.get("cacheRead", 0) + u.get("output", 0))
        m["llm_s"] += (msg.get("durationMs") or 0) / 1000
        sr = msg.get("stopReason"); m["stop_reasons"][sr] = m["stop_reasons"].get(sr, 0) + 1
        for c in msg.get("content") or []:
            if c.get("type") == "toolCall":
                m["tool_calls"] += 1; m["by_tool"][c["name"]] = m["by_tool"].get(c["name"], 0) + 1
                calls[c["id"]] = (c["name"], c.get("arguments") or {})
            elif c.get("type") == "thinking": m["think_chars"] += len(c.get("thinking", ""))
            elif c.get("type") == "text": m["text_chars"] += len(c.get("text", ""))
    elif role == "toolResult":
        out = "".join(c.get("text", "") for c in msg.get("content") or [] if c.get("type") == "text")
        m["tool_s"] += (msg.get("durationMs") or 0) / 1000
        if msg.get("isError"): m["tool_errors"] += 1
        if "BLOCKED by the bench guard" in out: m["guard_blocks"] += 1
        name, args = calls.get(msg.get("toolCallId"), (msg.get("toolName"), {}))
        if name == "bash":
            for k in kind(args.get("command", "")):
                ok = None
                if k == "verify": ok = bool(re.search(r"^VERIFY PASS\s*$", out, re.M))
                elif k == "lint": ok = lint_ok(out)
                elif k == "geocheck": ok = "no problems" in out
                elif k == "selftest":
                    s = re.findall(r"(\d+) passed, (\d+) failed", out); ok = bool(s) and s[-1][1] == "0"
                elif k == "playthrough":
                    s = re.findall(r"playthrough: (\d+) passed, (\d+) failed", out); ok = bool(s) and s[-1][1] == "0"
                elif k == "testserver_start": ok = bool(re.search(r"join port \d+ open", out))
                elif k == "bot_start": ok = "joined" in out
                tries[k].append(ok)

def first_ok(lst):
    for i, v in enumerate(lst):
        if v: return i + 1
    return None

final_text = ""
if last_assistant:
    final_text = "".join(c.get("text", "") for c in last_assistant.get("content") or [] if c.get("type") == "text")
m.update(model=model, wall_min=round((max(times) - min(times)) / 60, 1) if times else 0,
         llm_min=round(m["llm_s"] / 60, 1), tool_min=round(m["tool_s"] / 60, 1),
         tok_per_s=round(m["out_tokens"] / m["llm_s"], 1) if m["llm_s"] else None,
         exit_code=exit_code, last_stop=(last_assistant or {}).get("stopReason"),
         finished=bool(exit_code == 0 and last_assistant and last_assistant.get("stopReason") == "stop" and len(final_text) > 200),
         final_report_chars=len(final_text),
         tries={k: {"runs": len(v), "ok": sum(1 for x in v if x), "first_ok": first_ok(v)} for k, v in tries.items()})
del m["llm_s"], m["tool_s"]
print(json.dumps(m, ensure_ascii=False, indent=1))
