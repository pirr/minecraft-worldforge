#!/usr/bin/env bash
# A fresh builder workspace: a copy of engine/ (no worlds) plus the plan (PLAN_SRC) as PLAN.json in its root.
#   pipeline/prep.sh
set -euo pipefail
. "$(dirname "$0")/lib/env.sh"
S=$PB_SLOT; ID=$PB_ID
docker ps -a --format '{{.Names}}' | grep -qx "mc-$ID-test" && docker rm -f "mc-$ID-test" >/dev/null
wf_fresh_workspace "$S"
[ -n "${PLAN_SRC:-}" ] && cp "$PLAN_SRC" "$S/PLAN.json"
# the sheet too: content-check reads its SIZE "~N минут" for the playing time it asks of the world
[ -n "${SHEET_SRC:-}" ] && [ -f "$SHEET_SRC" ] && cp "$SHEET_SRC" "$S/SHEET.txt"
# WF_PROMPT_LANG=en: the plan format in English too (the builders read it; texts for players stay Russian)
[ "${WF_PROMPT_LANG:-ru}" = en ] && cp "$WF_PIPELINE/planner/PLAN-SCHEMA.en.md" "$S/tools/worldkit/PLAN-SCHEMA.md"
echo "workspace ready at $S: world id $ID, test port $TEST_PORT"
