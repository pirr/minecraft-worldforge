#!/usr/bin/env bash
# Run an experiment: a series of builds described in experiments/<name>/plan.txt (format: experiments/README.md).
#   pipeline/queue.sh <experiment name | folder | plan file> [--dry]
#   --dry   only list the builds
# Every build records the experiment name, the repeat number and the code version in <run>/run-info.json;
# ./wf results --exp <name> sums them up. Builds wait for the model lock, so a queue can be started while
# something else runs. A failed build does not stop the queue.
set -uo pipefail
P=$(cd "$(dirname "$0")" && pwd); . "$P/lib/env.sh"
ARG=${1:?experiment name, folder or plan file}; DRY=0; [ "${2:-}" = --dry ] && DRY=1
if [ -f "$ARG" ]; then PLAN=$ARG
elif [ -f "$ARG/plan.txt" ]; then PLAN=$ARG/plan.txt
elif [ -f "$WF_ROOT/experiments/$ARG/plan.txt" ]; then PLAN=$WF_ROOT/experiments/$ARG/plan.txt
else echo "no experiment $ARG (looked for $ARG, $ARG/plan.txt, experiments/$ARG/plan.txt)"; exit 1; fi
PLAN=$(realpath "$PLAN")
EXP=$(basename "$(dirname "$PLAN")"); [ "$(basename "$PLAN")" = plan.txt ] || EXP=$(basename "$PLAN" .txt)

# parse: VAR=value lines set the environment for the builds below them; other lines are builds
mapfile -t JOBS < <(python3 - "$PLAN" "$WF_ROOT" <<'PY'
import os, re, shlex, sys
plan, root = sys.argv[1], sys.argv[2]
env, n = {}, 0
FLAGS = {"--staged": ("WF_BUILDER", "staged"), "--single": ("WF_BUILDER", "single"), "--review": ("WF_REVIEW", "1"),
         "--no-review": ("WF_REVIEW", "0")}
for ln, line in enumerate(open(plan, encoding="utf-8"), 1):
    line = line.split("#", 1)[0].strip()
    if not line: continue
    m = re.fullmatch(r"([A-Z][A-Z0-9_]*)=(.*)", line)
    if m:
        env[m.group(1)] = m.group(2).strip().strip('"').strip("'"); continue
    words, own, reps = shlex.split(line), dict(env), 1
    args = []
    for w in words:
        if w in FLAGS: own[FLAGS[w][0]] = FLAGS[w][1]
        elif re.fullmatch(r"x\d+", w): reps = int(w[1:])
        elif re.fullmatch(r"[A-Z][A-Z0-9_]*=.*", w): k, v = w.split("=", 1); own[k] = v
        else: args.append(w)
    if len(args) != 4:
        sys.exit(f"{plan}:{ln}: want <sheet> <id> <Name> <prefix> [--staged|--review|xN|VAR=value], got: {line}")
    sheet = args[0] if os.path.isabs(args[0]) else os.path.join(root, args[0])
    if not os.path.isfile(sheet): sys.exit(f"{plan}:{ln}: no sheet {args[0]}")
    for r in range(1, reps + 1):
        n += 1
        e = dict(own, WF_REPEAT=str(r))
        print("\t".join([str(n), " ".join(f"{k}={shlex.quote(v)}" for k, v in sorted(e.items())), sheet, *args[1:]]))
PY
) || exit 1
[ ${#JOBS[@]} -gt 0 ] || { echo "$PLAN: no builds"; exit 1; }

echo "experiment $EXP: ${#JOBS[@]} builds, code $(git -C "$WF_ROOT" describe --tags --always --dirty 2>/dev/null)"
for j in "${JOBS[@]}"; do IFS=$'\t' read -r n env sheet id name pfx <<<"$j"; echo "  $n. ${sheet#$WF_ROOT/} $id $name $pfx  $env"; done
[ $DRY = 1 ] && exit 0
[ -n "$(git -C "$WF_ROOT" status --porcelain --untracked-files=no 2>/dev/null)" ] &&
  echo "note: the code has uncommitted changes - the runs record it as '-dirty' (commit first for a clean comparison)"

# a copy made by ./wf worktree runs its experiments with its own .wf: WF_STUDIO_JOBS (its .env, set by ./wf worktree) is the
# jobs folder of the main copy, whose studio then shows this experiment as its "queue" job (2026-12-08: prompt-lang ran in
# worldforge-exp and the studio showed nothing). Not when the studio's own queue job is running.
SJ=${WF_STUDIO_JOBS:-}
if [ -n "$SJ" ] && [ "$(realpath -m "$SJ")" != "$(realpath -m "$WF_HOME/jobs")" ] && mkdir -p "$SJ" 2>/dev/null; then
  if p=$(cat "$SJ/queue.pid" 2>/dev/null) && [ "$p" != $$ ] && kill -0 "$p" 2>/dev/null; then
    echo "note: the studio of $SJ shows another queue (pid $p) - this one is not shown there"
  else
    rm -f "$SJ/queue.rc" "$SJ/queue.fg"; echo $$ >"$SJ/queue.pid"; date +%s >"$SJ/queue.started"
    echo "$P/queue.sh $EXP" >"$SJ/queue.cmd"; echo "$WF_LOGS/queue-$EXP.log" >"$SJ/queue.log"
    trap 'rc=$?; [ "$(cat "$SJ/queue.pid" 2>/dev/null)" = $$ ] && echo $rc >"$SJ/queue.rc"' EXIT
  fi
fi

# <jobs>/queue.next: experiments waiting after this one (the studio lists them); this one is not waiting any more
for q in "$WF_HOME/jobs/queue.next" ${SJ:+"$SJ/queue.next"}; do [ -f "$q" ] && sed -i "/^$EXP\$/d" "$q"; done

LOG=$WF_LOGS/queue-$EXP.log; ok=0; fail=0
for j in "${JOBS[@]}"; do
  IFS=$'\t' read -r n env sheet id name pfx <<<"$j"
  # WF_QUEUE_FROM=n: start at build n (a queue stopped by hand to fix the bench goes on where it was, not from build 1)
  if [ "$n" -lt "${WF_QUEUE_FROM:-1}" ]; then echo "== $(date '+%F %T') [$EXP $n/${#JOBS[@]}] $id: skipped (WF_QUEUE_FROM=$WF_QUEUE_FROM)" | tee -a "$LOG"; continue; fi
  echo "== $(date '+%F %T') [$EXP $n/${#JOBS[@]}] $id  $env" | tee -a "$LOG"
  # values derived from others by lib/env.sh are dropped, so the build derives them again from this line's settings
  # (a plan that changes WF_MODEL_PLANNER also changes the reviewer; WF_TEST_PORT also the port the tools use)
  rf=$(mktemp)
  ( unset WF_MODEL_PLANNER WF_MODEL_WRITER WF_MODEL_REVIEW TEST_PORT PB_PORT
    eval "export $env"; export WF_EXPERIMENT=$EXP WF_RUN_DIR_FILE=$rf; "$P/build-world.sh" "$sheet" "$id" "$name" "$pfx" )
  rc=$?
  r=$(cat "$rf" 2>/dev/null); rm -f "$rf"
  v=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get('verdict'))" "$r/score.json" 2>/dev/null || echo "no verdict")
  [ -n "$r" ] || v="no run folder"
  echo "== $(date '+%F %T') [$EXP $n/${#JOBS[@]}] $id: $v (exit $rc${r:+, ${r#$WF_ROOT/}})" | tee -a "$LOG"
  [ $rc = 0 ] && ok=$((ok + 1)) || fail=$((fail + 1))
  [ $rc = 143 ] && { echo "stopped"; exit 143; }
done
echo "== $(date '+%F %T') experiment $EXP done: ${#JOBS[@]} builds" | tee -a "$LOG"
python3 "$P/results.py" --exp "$EXP"
