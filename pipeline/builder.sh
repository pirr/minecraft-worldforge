#!/usr/bin/env bash
# One builder agent builds the whole world by the plan in a fresh workspace, then the independent check (score.sh).
#   RUN_DIR=<run> PLAN_SRC=<plan.json> SHEET_SRC=<sheet.txt> pipeline/builder.sh       (build-world.sh calls it)
#   env: WF_BUILD_LIMIT = wall-clock cap for the agent in seconds (default 5400)
set -uo pipefail
P=$(cd "$(dirname "$0")" && pwd); . "$P/lib/env.sh"
wf_need_model
R=${RUN_DIR:?RUN_DIR}; S=$PB_SLOT; ID=$PB_ID; NAME=$PB_NAME; PFX=$PB_PFX; M=$WF_MODEL_BUILDER
LIMIT=${WF_BUILD_LIMIT:-5400}
mkdir -p "$R/session"
"$P/prep.sh" | tee "$R/prep.txt" || exit 1
TPL=$P/prompts/builder.txt; [ "$WF_PROMPT_LANG" = en ] && TPL=$P/prompts/builder.en.txt
python3 - "$TPL" "$R/prompt.txt" "$PLAN_SRC" "${SHEET_SRC:-}" "$S" "$ID" "$NAME" "$PFX" "$TEST_PORT" <<'PY' || exit 1
import json, sys
tpl, out, plan, sheet, d, wid, name, pfx, port = sys.argv[1:10]
p = json.load(open(plan)); t = open(tpl).read()
sh = open(sheet).read() if sheet else ""
if "СЦЕНАРНЫЙ ЛИСТ:" in sh: sh = sh.split("СЦЕНАРНЫЙ ЛИСТ:", 1)[1].strip()
for k, v in {"{DIR}": d, "{ID}": wid, "{NAME}": name, "{PFX}": pfx, "{PORT}": port, "{SHEETLINT}": ",",
             "{TITLE}": p.get("world", {}).get("title", ""), "{SHEET}": sh,
             "{PLAN}": json.dumps(p, ensure_ascii=False, indent=1)}.items():
    t = t.replace(k, v)
open(out, "w").write(t)
PY
echo "$M" >"$R/model.txt"; echo single >"$R/variant.txt"; "$PI" --version >"$R/pi-version.txt" 2>&1
date -u +%FT%TZ >"$R/launched-at.txt"; t0=$(date +%s)
cd "$S"
GUARD_NO_ENGINE=1 GUARD_ROOT=$S GUARD_ID=$ID GUARD_PFX=$PFX GUARD_LOG=$R/guard.jsonl SHEET_FILE=$R/prompt.txt REVIEW_MODEL=$WF_MODEL_REVIEW \
  timeout -k 60 "$LIMIT" "$PI" --model "wf/$M" --thinking "$WF_THINKING_BUILDER" -p --session-dir "$R/session" \
  -e "$P/guard.ts" -e "$P/verifygate.ts" --no-context-files "$(cat "$R/prompt.txt")" </dev/null >"$R/stdout.txt" 2>"$R/stderr.txt"
ec=$?; echo $ec >"$R/exit-code.txt"; echo $(( $(date +%s) - t0 )) >"$R/wall-seconds.txt"; date -u +%FT%TZ >"$R/finished-at.txt"
cp "$R/stdout.txt" "$R/agent-report.md"
python3 "$P/metrics.py" "$R"/session/*.jsonl "$ec" >"$R/metrics.json" 2>&1
"$P/score.sh" "$R"
