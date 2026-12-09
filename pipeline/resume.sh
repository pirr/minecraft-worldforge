#!/usr/bin/env bash
# Resume a staged build (stability plan, phase 2): a new run that starts from the state a stopped build had before one of its
# stages and builds from there on - the stages before it are not built again (a stop at step 5 of a 3-hour build costs the
# rest of the build, not all of it). Then the final verify and the independent check (score.sh), as in a build.
#   pipeline/resume.sh <run dir> [stage label]      label: the stage to start from (default: the stage where the run stopped)
#     e.g. pipeline/resume.sh runs/1209-0622-world-morozko step04-zashchita_sanej
#   env: like replay.sh - the run's model, prompt language and thinking unless given; WF_STAGED_MIN (240) minutes
# Result: runs/<date>-world-<id>/ like a build, with resumed-from.json (run, stage) and the old run's simplified steps.
set -uo pipefail
P=$(cd "$(dirname "$0")" && pwd); . "$P/lib/env.sh"
RUN=$(realpath "${1:?run dir}"); LABEL=${2:-}
[ -f "$RUN/plan.json" ] && [ -d "$RUN/stages" ] || { echo "resume: $RUN is not a staged build (no plan.json or stages/)"; exit 1; }
if [ -z "$LABEL" ]; then
  LABEL=$(python3 -c "
import json, sys
st = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
print(next((e.get('stage', '') for e in reversed(st) if e.get('event') == 'STOP'), ''))" "$RUN/events.jsonl" 2>/dev/null)
  [ -n "$LABEL" ] || { echo "resume: $(basename "$RUN") did not stop at a stage - name the stage to start from:"; python3 "$P/replay.py" labels "$RUN"; exit 1; }
fi
python3 "$P/replay.py" labels "$RUN" | awk '{print $1}' | grep -qx -- "$LABEL" || { echo "resume: no stage $LABEL in $RUN:"; python3 "$P/replay.py" labels "$RUN"; exit 1; }

eval "$(python3 - "$RUN" <<'PY'
import json, os, re, shlex, sys
r = sys.argv[1]; m = json.load(open(r + "/run-info.json")) if os.path.exists(r + "/run-info.json") else {}
wid = m.get("id") or re.sub(r"^.*-world-([a-z0-9]+).*$", r"\1", os.path.basename(r))
v = {"PB_ID": wid, "PB_NAME": m.get("name") or wid.capitalize(), "PB_PFX": m.get("prefix") or wid[:3],
     "RUN_MODEL": m.get("model_builder") or (open(r + "/model.txt").read().strip() if os.path.exists(r + "/model.txt") else ""),
     "RUN_LANG": m.get("prompt_lang", ""), "RUN_THINK": m.get("thinking_builder", "")}
print("\n".join(f"{k}={shlex.quote(str(x))}" for k, x in v.items()))
PY
)"
export PB_ID PB_NAME PB_PFX
export WF_MODEL_BUILDER=${WF_MODEL_BUILDER_RESUME:-${RUN_MODEL:-$WF_MODEL_BUILDER}}
[ -n "$RUN_LANG" ] && export WF_PROMPT_LANG=$RUN_LANG; [ -n "$RUN_THINK" ] && export WF_THINKING_BUILDER=$RUN_THINK
ls "$RUN"/stages | grep -q '^site-.*-final-' && export WF_STRUCT_SPLIT=${WF_STRUCT_SPLIT:-1}
wf_need_model
wf_lock_model "resume $(basename "$RUN") from $LABEL"
trap 'wf_llm_stop; wf_unlock_model' EXIT
trap 'docker rm -f "mc-$PB_ID-test" >/dev/null 2>&1; exit 143' TERM INT

R=$WF_RUNS/$(date +%m%d-%H%M)-world-$PB_ID; [ -e "$R" ] && R=$R-$(date +%S)
mkdir -p "$R/stages"; echo "run folder: $R"; [ -n "${WF_RUN_DIR_FILE:-}" ] && echo "$R" >"$WF_RUN_DIR_FILE"
mark() { echo "== $(date '+%T') $*" | tee -a "$R/phases.txt"; }
cp "$RUN/plan.json" "$R/"; [ -f "$RUN/sheet.txt" ] && cp "$RUN/sheet.txt" "$R/"
[ -f "$RUN/simplified.json" ] && cp "$RUN/simplified.json" "$R/"
wf_run_info "$R" "$R/sheet.txt"
echo "{\"run\": \"$RUN\", \"stage\": \"$LABEL\"}" >"$R/resumed-from.json"
wf_engine_snapshot "$R" || { echo "could not snapshot the engine"; exit 1; }
python3 "$P/lib/gen-models.py" >/dev/null || { echo "could not write the model list"; exit 1; }
wf_llm_start || { echo "the model server did not start"; exit 1; }
wf_run_info_server "$R"

export PLAN_SRC=$R/plan.json SHEET_SRC=$R/sheet.txt
mark "builder (staged, resumed from $LABEL of $(basename "$RUN")): building the world"
"$P/prep.sh" >"$R/prep.txt" 2>&1 || exit 1
( cd "$PB_SLOT" && tools/worldkit/new-world.sh "$PB_ID" "$PB_NAME" "$PB_PFX" ) >>"$R/prep.txt" 2>&1
python3 "$P/replay.py" restore "$RUN" "$LABEL" "$PB_SLOT" | tee "$R/restore.json"
echo "$WF_MODEL_BUILDER" >"$R/model.txt"; echo staged >"$R/variant.txt"; date -u +%FT%TZ >"$R/launched-at.txt"; tb=$(date +%s)
( cd "$PB_SLOT" && timeout -k 60 $(( ${WF_STAGED_MIN:-240} * 60 + 600 )) python3 "$P/staged.py" "$WF_MODEL_BUILDER" "$R" --from "$LABEL" ) >"$R/staged.log" 2>&1; echo $? >"$R/exit-code.txt"
echo $(( $(date +%s) - tb )) >"$R/wall-seconds.txt"
python3 "$P/stagemetrics.py" "$R" >"$R/metrics.json" 2>&1
"$P/score.sh" "$R"
v=$(python3 -c "import json; print(json.load(open('$R/score.json')).get('verdict'))" 2>/dev/null || echo "?")
mark "done: verdict $v - $R"
true
