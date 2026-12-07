#!/usr/bin/env python3
"""Writes the coding agent's model list ($PI_CODING_AGENT_DIR/models.json) from .env: one provider "wf" with the
builder and planner models. The key is not copied into the file: pi reads it from $WF_API_KEY at request time.
  python3 pipeline/lib/gen-models.py        (setup.sh runs it; run it again after editing .env)"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wfenv  # noqa: E402

E = os.environ
api = E.get("WF_API", "openai-completions")
models = []
for m in dict.fromkeys(x for x in (wfenv.MODEL_BUILDER, wfenv.MODEL_PLANNER) if x):
    entry = {"id": m, "name": m, "reasoning": E.get("WF_REASONING", "1") == "1",
             "contextWindow": int(E.get("WF_CONTEXT", "131072")), "maxTokens": int(E.get("WF_MAX_TOKENS", "32768")),
             "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}
    models.append(entry)
if not models:
    sys.exit("gen-models: WF_MODEL_BUILDER is not set in .env")

prov = {"api": api, "apiKey": "$WF_API_KEY" if E.get("WF_API_KEY") else "none", "models": models}
if api == "anthropic-messages":
    prov["baseUrl"] = E.get("WF_BASE_URL") or "https://api.anthropic.com"
else:
    prov["baseUrl"] = E.get("WF_BASE_URL", "http://localhost:11434/v1")
    prov["compat"] = {"supportsDeveloperRole": False, "supportsReasoningEffort": E.get("WF_SEND_EFFORT", "0") == "1"}

d = E["PI_CODING_AGENT_DIR"]
os.makedirs(d, exist_ok=True)
json.dump({"providers": {"wf": prov}}, open(os.path.join(d, "models.json"), "w"), indent=2)
s = os.path.join(d, "settings.json")
if not os.path.exists(s):
    json.dump({"enableAnalytics": False, "quietStartup": True}, open(s, "w"), indent=2)
print(f"models.json: provider wf ({api}, {prov['baseUrl']}): {', '.join(m['id'] for m in models)}")
