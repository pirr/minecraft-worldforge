#!/usr/bin/env bash
# Stage replay bench (stability plan, phase 0): run ONE stage of a finished staged build K times from the state it started from,
# and report how often its gate passes. The main metric for a change to prompts, gates, the engine or the model: a build is one
# sample of ~20 stages; a replay is K samples of the stage that matters, in minutes instead of hours.
#   pipeline/replay.sh <run dir> <stage label> [K=4]
#   pipeline/replay.sh <run dir> --list                  the run's stages, which saved their state, how many attempts each took
#     e.g. pipeline/replay.sh runs/1209-0156-world-morozko quests 4
#   env: the run's own settings are used (model, prompt language, thinking, split structures from run-info.json / stages/);
#        anything else the run's experiment set (WF_* in its queue line) must be given again, e.g. WF_KEEP_THINKING=2 pipeline/replay.sh ...
#        WF_REPLAY_MODEL=<model> to replay with another model; STAGE_ATTEMPTS (3) attempts per repeat, like a build;
#        WF_REPLAY_MIN (120) minutes per repeat
# Result: runs/replay/<date>-<run>-<label>/ r1..rK (each a staged run dir: events.jsonl, stages/, staged.log), replay.json,
# summary.json (pass rate, pass on the first attempt, gate pass per attempt, minutes). Uses the workspace, the test port and
# the model like a build (it waits for the model lock).
set -uo pipefail
P=$(cd "$(dirname "$0")" && pwd); . "$P/lib/env.sh"
RUN=$(realpath "${1:?run dir}"); LABEL=${2:?stage label (--list shows them)}; K=${3:-4}
[ -f "$RUN/plan.json" ] && [ -d "$RUN/stages" ] || { echo "replay: $RUN is not a staged build (no plan.json or stages/)"; exit 1; }
if [ "$LABEL" = --list ]; then python3 "$P/replay.py" labels "$RUN"; exit 0; fi
[[ $K =~ ^[1-9][0-9]?$ ]] || { echo "replay: K must be 1..99"; exit 1; }
python3 "$P/replay.py" labels "$RUN" | awk '{print $1}' | grep -qx -- "$LABEL" || { echo "replay: no stage $LABEL in $RUN:"; python3 "$P/replay.py" labels "$RUN"; exit 1; }

# the run's settings (the environment wins)
eval "$(python3 - "$RUN" <<'PY'
import json, os, re, shlex, sys
r = sys.argv[1]; m = json.load(open(r + "/run-info.json")) if os.path.exists(r + "/run-info.json") else {}
wid = m.get("id") or re.sub(r"^.*-world-([a-z0-9]+).*$", r"\1", os.path.basename(r))
v = {"PB_ID": wid, "PB_NAME": m.get("name") or wid.capitalize(), "PB_PFX": m.get("prefix") or wid[:3],
     "RUN_MODEL": m.get("model_builder") or (open(r + "/model.txt").read().strip() if os.path.exists(r + "/model.txt") else ""),
     "RUN_LANG": m.get("prompt_lang", ""), "RUN_THINK": m.get("thinking_builder", ""), "RUN_CODE": m.get("code", "")}
print("\n".join(f"{k}={shlex.quote(str(x))}" for k, x in v.items()))
PY
)"
export PB_ID PB_NAME PB_PFX
export WF_MODEL_BUILDER=${WF_REPLAY_MODEL:-${RUN_MODEL:-$WF_MODEL_BUILDER}}
[ -n "$RUN_LANG" ] && export WF_PROMPT_LANG=$RUN_LANG; [ -n "$RUN_THINK" ] && export WF_THINKING_BUILDER=$RUN_THINK
ls "$RUN"/stages | grep -q '^site-.*-final-' && export WF_STRUCT_SPLIT=${WF_STRUCT_SPLIT:-1}
wf_need_model

OUT=$WF_RUNS/replay/$(date +%m%d-%H%M)-$(basename "$RUN")-$LABEL; mkdir -p "$OUT"
wf_lock_model "replay $LABEL of $(basename "$RUN") x$K"
trap 'wf_llm_stop; wf_unlock_model' EXIT
trap 'docker rm -f "mc-$PB_ID-test" >/dev/null 2>&1; exit 143' TERM INT
wf_engine_snapshot "$OUT" || { echo "could not snapshot the engine"; exit 1; }
python3 "$P/lib/gen-models.py" >/dev/null || { echo "could not write the model list"; exit 1; }
wf_llm_start || { echo "the model server did not start"; exit 1; }
python3 - "$OUT/replay.json" <<PY
import json, subprocess, sys, time
g = lambda *a: subprocess.run(["git", "-C", "$WF_ROOT", *a], capture_output=True, text=True).stdout.strip()
json.dump({"run": "$RUN", "label": "$LABEL", "k": $K, "model": "$WF_MODEL_BUILDER", "thinking": "$WF_THINKING_BUILDER",
           "prompt_lang": "$WF_PROMPT_LANG", "split": "${WF_STRUCT_SPLIT:-0}" == "1", "run_code": "$RUN_CODE",
           "code": g("describe", "--tags", "--always", "--dirty"), "engine": open("$OUT/engine-sha.txt").read().strip(),
           "started": time.strftime("%Y-%m-%dT%H:%M:%S%z")}, open(sys.argv[1], "w"), indent=1)
PY
echo "replay: stage $LABEL of $(basename "$RUN") x$K -> $OUT"
for k in $(seq 1 "$K"); do
  RR=$OUT/r$k; mkdir -p "$RR"
  cp "$RUN/plan.json" "$RR/"; [ -f "$RUN/sheet.txt" ] && cp "$RUN/sheet.txt" "$RR/"
  echo "$WF_MODEL_BUILDER" >"$RR/model.txt"; echo staged >"$RR/variant.txt"
  PLAN_SRC=$RR/plan.json SHEET_SRC=$RR/sheet.txt "$P/prep.sh" >"$RR/prep.txt" 2>&1 || { echo "r$k: prep failed (see $RR/prep.txt)"; continue; }
  ( cd "$PB_SLOT" && tools/worldkit/new-world.sh "$PB_ID" "$PB_NAME" "$PB_PFX" ) >>"$RR/prep.txt" 2>&1
  python3 "$P/replay.py" restore "$RUN" "$LABEL" "$PB_SLOT" | tee "$RR/restore.json"
  t0=$(date +%s)
  ( cd "$PB_SLOT" && STAGED_NO_FINAL=1 timeout -k 60 $(( ${WF_REPLAY_MIN:-120} * 60 )) python3 "$P/staged.py" "$WF_MODEL_BUILDER" "$RR" --only "$LABEL" ) >"$RR/staged.log" 2>&1
  echo $? >"$RR/exit-code.txt"; echo $(( $(date +%s) - t0 )) >"$RR/wall-seconds.txt"
  docker rm -f "mc-$PB_ID-test" >/dev/null 2>&1
  python3 "$P/replay.py" summary "$OUT" | sed -n "1p;$((k + 1))p"
done
python3 "$P/replay.py" summary "$OUT"
