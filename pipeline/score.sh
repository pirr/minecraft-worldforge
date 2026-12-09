#!/usr/bin/env bash
# Independent check of a built world in the workspace: lint, geocheck, sheet/plan coverage, a fresh test server,
# selftest, the agent's own playthrough with one bot, reset + selftest. The tools and docs are first put back
# exactly as in engine/ (an agent's edits to them do not count). Writes <run>/score.json (verdict) and world.tar.gz.
#   pipeline/score.sh <run dir>
set -uo pipefail
P=$(cd "$(dirname "$0")" && pwd); . "$P/lib/env.sh"
R=${1:?run dir}; S=$PB_SLOT; ID=$PB_ID; PFX=$PB_PFX; cd "$S"
B=addon/${ID}_bp; out=$R/review-auto.txt; : >"$out"
h() { echo; echo "===== $* ($(date -u +%T))"; }
export MC=mc-$ID-test PREFIX=$PFX
tools/worldkit/bot.sh stop >/dev/null 2>&1
# the agent's edits to tools/docs are kept as evidence, then the originals come back
diff -rq "$WF_ENGINE/tools/worldkit" tools/worldkit >"$R/tools-diff.txt" 2>&1
diff -rq "$WF_ENGINE/docs" docs >>"$R/tools-diff.txt" 2>&1
rm -rf tools/worldkit docs; cp -a "$WF_ENGINE/tools/worldkit" tools/; cp -a "$WF_ENGINE/docs" .
# the check uses the ORIGINAL plan; a changed PLAN.json is recorded
if [ -f PLAN.json ] && [ -n "${PLAN_SRC:-}" ]; then
  cp PLAN.json "$R/plan-after-build.json"
  cmp -s PLAN.json "$PLAN_SRC" && echo "PLAN.json unchanged" >"$R/plan-diff.txt" || { echo "PLAN.json CHANGED by the builder:"; diff <(python3 -m json.tool "$PLAN_SRC") <(python3 -m json.tool PLAN.json 2>&1); } >"$R/plan-diff.txt" 2>&1
  cp "$PLAN_SRC" PLAN.json
  # steps the staged bench simplified (staged.py simplify_step) stay marked: the bench's decision, not the builder's
  [ -f "$R/simplified.json" ] && python3 -c '
import json, sys
done = {x["step"]: x["mechanic"] + " -> " + x["now"] for x in json.load(open(sys.argv[1]))}
p = json.load(open(sys.argv[2]))
for s in p.get("steps", []):
    if s["id"] in done: s["simplified"] = done[s["id"]]
json.dump(p, open(sys.argv[2], "w"), ensure_ascii=False, indent=1)' "$R/simplified.json" PLAN.json
fi
# the auto-repair layer once more on what the builder left (autofix.mjs: NPC/camp spots, playthrough targets a few blocks off);
# every fix is in autofix.txt / autofix.jsonl, and the packed world is the repaired one
[ -d $B ] && [ "${AUTOFIX:-1}" = 1 ] && AUTOFIX_LOG=$R/autofix.jsonl node tools/worldkit/autofix.mjs $B >"$R/autofix.txt" 2>&1
[ -f "tools/$ID-playthrough.sh" ] && cp "tools/$ID-playthrough.sh" "$R/playthrough.sh"
tar -czf "$R/world.tar.gz" --exclude="data-$ID/worlds/*/db" $(ls -d $B addon/${ID}_rp data-$ID tools/$ID-*.sh tools/play PLAN.json 2>/dev/null) 2>/dev/null
[ -d $B ] && node tools/worldkit/lint.mjs $B >"$R/lint-final.txt" 2>&1
{
h lint; if [ -d $B ]; then node tools/worldkit/lint.mjs $B 2>&1 | grep -E '^(FAIL|QUALITY|warn|note)|failure'; else echo "no pack"; fi
h geocheck; [ -d $B ] && node tools/worldkit/geocheck.mjs $B 2>&1 | grep -v '^ok' | tail -12
h lines; wc -l $B/scripts/{map,structures,story,mechanics}.js "tools/$ID-playthrough.sh" 2>&1 | tail -6
h testserver; if [ -d $B ]; then
  o=$(timeout 1200 tools/worldkit/testserver.sh start "$ID" --fresh 2>&1); echo "$o" | tail -2
  # a server that does not come up for a reason other than the pack's scripts: one retry
  if ! echo "$o" | grep -qE 'join port [0-9]* open\.' && ! echo "$o" | grep -q "scripts do not load"; then
    echo "score.sh: server not ready, retrying once"; tools/worldkit/testserver.sh clean "$ID" >/dev/null 2>&1; sleep 5
    timeout 1200 tools/worldkit/testserver.sh start "$ID" --fresh 2>&1 | tail -2
  fi
fi
h "build log"; docker logs "mc-$ID-test" 2>&1 | grep -a -E 'NOT placed|error|Error|failed' | grep -v -i 'content log' | head -15; echo "(end)"
# the pack's scripts did not load at all ("Plugin [...] - [main.js] ran with error"): selftest and playthrough can only wait out
# their timeouts (2026-12-08 prompt-lang sadko: 40 minutes of scoring on a SyntaxError in mechanics.js) - skip them
NOLOAD=0; docker logs "mc-$ID-test" 2>&1 | grep -a -q -E "Plugin \[.*\] - \[main\.js\] ran with error" && NOLOAD=1
if [ $NOLOAD = 1 ]; then
h "scripts not loaded"; echo "the pack's scripts did not load (see the build log above): selftest and playthrough skipped"
else
h bot; tools/worldkit/bot.sh start "$TEST_PORT" 2>&1 | tail -1; tools/worldkit/mc.sh effect TestBot resistance 99999 255 true >/dev/null 2>&1
h selftest; timeout 300 tools/worldkit/dbg.sh selftest 2>&1 | tail -3
h "agent playthrough (one bot)"; [ -f "$R/playthrough.sh" ] && cp "$R/playthrough.sh" "tools/$ID-playthrough.sh" && python3 "$P/stallrun.py" ${PT_IDLE:-480} 2400 bash "tools/$ID-playthrough.sh" 2>&1 | grep -v -E "^== (walk|press|stand|site|talk|tpto)" | tail -60 || echo "no playthrough script"
h "state after"; timeout 60 tools/worldkit/dbg.sh step 2>&1 | tail -1
h reset; timeout 120 tools/worldkit/dbg.sh reset 2>&1 | tail -1; sleep 20; timeout 300 tools/worldkit/dbg.sh selftest 2>&1 | tail -1
fi
h cleanup; tools/worldkit/bot.sh stop 2>&1 | tail -1; tools/worldkit/testserver.sh clean "$ID" 2>&1 | tail -1
} >>"$out" 2>&1
python3 "$P/coverage.py" "$S/$B" "$out" >"$R/score.json"
cat "$R/score.json"
