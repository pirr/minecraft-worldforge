#!/usr/bin/env bash
# A fresh builder workspace: a copy of engine/ (no worlds) plus the plan (PLAN_SRC) as PLAN.json in its root.
#   pipeline/prep.sh
set -euo pipefail
. "$(dirname "$0")/lib/env.sh"
S=$PB_SLOT; ID=$PB_ID
docker ps -a --format '{{.Names}}' | grep -qx "mc-$ID-test" && docker rm -f "mc-$ID-test" >/dev/null
wf_fresh_workspace "$S"
[ -n "${PLAN_SRC:-}" ] && cp "$PLAN_SRC" "$S/PLAN.json"
echo "workspace ready at $S: world id $ID, test port $TEST_PORT"
