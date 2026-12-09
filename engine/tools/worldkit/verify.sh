#!/usr/bin/env bash
# v5 (2026-12-05): --quick reuses the running test server (1-3 min instead of 6-12) when map.js and structures.js did not
# change since it was built; after a FAIL the server and the bot are kept for --quick. v4: selftest also without a playthrough script;
# v3: HINT lines (hints()) and a summary-line check before the server starts.
# One command for every check of a world, in order; stops at the first failing stage.
#   tools/worldkit/verify.sh <id> <prefix> [--quick] [--keep]
#   --quick: reuse the running test server (scripts reloaded, story reset) - only when map.js and structures.js are unchanged since
#            the server was built (else it runs the full check by itself). Use it after a fix of story.js, mechanics.js or the script.
# Stages: lint (the "under 40 minutes" failure is allowed for short test worlds) -> geocheck ->
# fresh test server -> TestBot (god mode) -> selftest -> tools/<id>-playthrough.sh (must end
# "playthrough: N passed, 0 failed") -> reset -> selftest again -> cleanup (unless --keep).
# Last line: "VERIFY PASS" or "VERIFY FAIL: <stage> - <what to do>". Takes 6-25 minutes (--quick: 1-5): run it in
# the foreground with a long timeout (2400 s). After a FAIL the test server and bot stay up: fix the cause and run verify.sh again
# (with --quick if you did not change map.js or structures.js). After VERIFY PASS they are removed.
set -uo pipefail
cd "$(dirname "$0")/../.."
ID=${1:?usage: verify.sh <id> <prefix> [--quick] [--keep]}; PFX=${2:?usage: verify.sh <id> <prefix> [--quick] [--keep]}; shift 2
QUICK=; KEEP=; for a in "$@"; do case $a in --quick) QUICK=1;; --keep) KEEP=--keep;; esac; done
P=addon/${ID}_bp; PT=tools/$ID-playthrough.sh
export MC=mc-$ID-test PREFIX=$PFX
PORT=${TEST_PORT:-19242}
stage() { echo; echo "===== verify: $* ($(date +%T))"; }
cleanup() { [ "$KEEP" = --keep ] && return; tools/worldkit/bot.sh stop >/dev/null 2>&1; tools/worldkit/testserver.sh clean "$ID" >/dev/null 2>&1; rm -f "$HASHF"; }
CACHE=${WORLDKIT_CACHE:-$HOME/.cache/worldkit}; HASHF=$CACHE/verify-$ID.build
buildhash() { cat "$P/scripts/map.js" "$P/scripts/structures.js" 2>/dev/null | sha1sum | cut -c1-16; }
# v5: after a FAIL the server stays (if it was started) so the next run can use --quick
SERVER_UP=
fail() {
  echo; echo "VERIFY FAIL: $*"
  # a server built by an earlier verify run stays too (a lint failure must not throw it away)
  [ -z "$SERVER_UP" ] && [ -f "$HASHF" ] && docker ps --format '{{.Names}}' | grep -qx "$MC" && SERVER_UP=1
  if [ -n "$SERVER_UP" ]; then echo "(the test server and TestBot are kept: after fixing story.js, mechanics.js or tools/$ID-playthrough.sh run   tools/worldkit/verify.sh $ID $PFX --quick   (1-5 min); after a change of map.js or structures.js run it without --quick)"
  else cleanup; fi
  exit 1
}
# v3 (v3): a HINT line under each FAIL kind seen in stalled runs (analysis-qwen-off-stalls.md)
hints() {  # stdin: selftest / playthrough output
  local seen=""
  while IFS= read -r l; do
    if [[ $l =~ FAIL\ fixture\ ([^:]+):\ ([^ ]+)\ at\ (-?[0-9]+)\ (-?[0-9]+)\ (-?[0-9]+)\ \(want\ ([^\)]+)\) ]]; then
      local id=${BASH_REMATCH[1]} got=${BASH_REMATCH[2]} want=${BASH_REMATCH[6]}
      local lines; lines=$(grep -n -- "${got#minecraft:}" "$P/scripts/structures.js" 2>/dev/null | cut -d: -f1 | head -6 | tr '\n' ' ')
      echo "HINT fixture $id: that cell holds $got, not $want - a build call puts another block into that cell.${lines:+ structures.js lines with ${got#minecraft:}: $lines- one of them covers the cell ${BASH_REMATCH[3]} ${BASH_REMATCH[4]} ${BASH_REMATCH[5]}.} Move that build or the fixture so they do not share the cell (check: dbg.sh col X Z on the server)."
    elif [[ $l =~ FAIL\ npc\ ([^ ]+)\ spot:\ stands\ on\ minecraft:air ]]; then
      echo "HINT npc ${BASH_REMATCH[1]}: the spot has no ground under it (it floats). Put the NPC on a built floor or a site's ground level, or build a floor there."
    elif [[ $l =~ FAIL\ expected\ step\ ([^,]+),\ but\ it\ is\ done ]]; then
      [[ $seen == *done* ]] || echo "HINT playthrough: the story is already finished at this point - after the last step the check must be 'expect done', not 'expect step ${BASH_REMATCH[1]}'."; seen="$seen done"
    elif [[ $l =~ FAIL\ expected\ step\ ([^,]+),\ but\ it\ is\ ([0-9.]+) ]]; then
      local want=${BASH_REMATCH[1]} got=${BASH_REMATCH[2]}
      [[ $seen == *"s$got "* ]] && continue; seen="$seen s$got "
      if awk "BEGIN{exit !($got < $want)}"; then
        echo "HINT playthrough: the story stays at step $got - the action before this check did not complete step $got. Every later FAIL follows from this one: fix step $got first (its trigger in story.js/mechanics.js, or the script's action for it), check with dbg.sh step on the server."
      else
        echo "HINT playthrough: the story is already at step $got, ahead of $want - a step completed too early (or the script expects a step that does not exist). Compare the step order in story.js with the expects in the script."
      fi
    fi
  done
}

[ -d "$P" ] || fail "setup - $P does not exist (tools/worldkit/new-world.sh $ID \"<Name>\" $PFX)"

# auto-repair first (autofix.mjs): an NPC or camp spot inside a block or in the air, a playthrough target 1-5 blocks off the spot
# players reach - the numbers lint already knows; FIXED lines say what moved (AUTOFIX=0 turns it off)
if [ "${AUTOFIX:-1}" = 1 ]; then node tools/worldkit/autofix.mjs "$P" --playthrough "$PT" 2>&1 | grep -E '^FIXED|^autofix: [1-9]'; fi
stage lint
out=$(node tools/worldkit/lint.mjs "$P" 2>&1); echo "$out" | grep -v '^ok '
n=$(echo "$out" | grep -o '[0-9]* failure(s)' | grep -o '^[0-9]*'); n=${n:-99}
# QUALITY lines (texts, riddle style, tuning - quality.mjs) are not failures; they are scored, not gated
[ "$n" -eq 0 ] || fail "lint - fix every FAIL line above (QUALITY lines are worth fixing but do not block)"
echo "lint OK ($(echo "$out" | grep -o '[0-9]* quality issue(s)' || echo '0 quality issue(s)'))"

stage geocheck
out=$(node tools/worldkit/geocheck.mjs "$P" 2>&1); echo "$out" | grep -v '^ok' | tail -15
echo "$out" | grep -q "no problems" || fail "geocheck - fix the problems above in map.js"

[ -f "$PT" ] && ! grep -qE '^[[:space:]]*summary\b' "$PT" && fail "playthrough - $PT has no 'summary' line: add the line   summary   as the very LAST line of the script (it prints 'playthrough: N passed, M failed', which verify needs). The script ends with: $(tail -3 "$PT" | tr '\n' '|' | cut -c1-200)"
# v4: no script yet -> still build the server and run selftest, then fail with the selftest result (feedback while the script is written)
nopt=; [ -f "$PT" ] || nopt=1

REUSE=
if [ -n "$QUICK" ]; then
  why=
  docker ps --format '{{.Names}}' | grep -qx "$MC" || why="no test server is running"
  [ -z "$why" ] && { [ -f "$HASHF" ] || why="this server was not built by verify.sh"; }
  [ -z "$why" ] && { [ "$(cat "$HASHF")" = "$(buildhash)" ] || why="map.js or structures.js changed since the server was built (the world's blocks must be built again)"; }
  if [ -n "$why" ]; then echo; echo "--quick not possible: $why - running the full check"; else REUSE=1; fi
fi
if [ -n "$REUSE" ]; then
stage "reuse the running test server (--quick): reload scripts, reset the story"
SERVER_UP=1
since=$(date -u +%FT%TZ)
tools/worldkit/mc.sh -c "$MC" reload >/dev/null 2>&1; sleep 8
errs=$(docker logs --since "$since" "$MC" 2>&1 | grep -a -E '\[Scripting\].*(Error|error)' | grep -v Profiler | tail -6)
[ -z "$errs" ] || { echo "$errs"; fail "reload - the scripts have errors after the reload (above): fix them"; }
tools/worldkit/bot.sh start "$PORT" 2>&1 | tail -1 | grep -q -E 'joined|already running' || fail "bot - TestBot did not join (tools/worldkit/bot.sh start $PORT)"
for b in $(ls "$CACHE"/bot-*.pid 2>/dev/null | sed 's|.*/bot-||; s|\.pid$||' | grep -v '^TestBot$'); do tools/worldkit/bot.sh stop "$b" >/dev/null 2>&1; done
tools/worldkit/mc.sh effect TestBot resistance 99999 255 true >/dev/null 2>&1
timeout 120 tools/worldkit/dbg.sh reset 2>&1 | tail -1; sleep 15
else
stage "test server (fresh world, a few minutes)"
tools/worldkit/bot.sh stop >/dev/null 2>&1
up='join port [0-9]* open\.'
out=$(timeout 1200 tools/worldkit/testserver.sh start "$ID" --fresh 2>&1); echo "$out" | tail -3
loaderr() { docker logs "$MC" 2>&1 | grep -aE '\[Scripting\].*([Ee]rror)' | grep -v Profiler | sed 's/^\[[^]]*\] *//' | sort -u | head -4; }
noload() { local e; e=$(loaderr); echo "$e"; fail "test server - the pack's scripts do not load, so no server can start. Script error: $(echo "$e" | head -1 | cut -c1-300)"; }
echo "$out" | grep -q "scripts do not load" && noload
echo "$out" | grep -q "$up" || { echo "retrying once (fresh server)"; tools/worldkit/testserver.sh clean "$ID" >/dev/null 2>&1; sleep 5; out=$(timeout 1200 tools/worldkit/testserver.sh start "$ID" --fresh 2>&1); echo "$out" | tail -3; }
echo "$out" | grep -q "scripts do not load" && noload
echo "$out" | grep -q "$up" || fail "test server - it did not get ready (no script error in its log: a fault of the server, not of the world). Last log lines: $(docker logs --tail 4 "$MC" 2>&1 | cut -c1-160 | tr '\n' '|')"
errs=$(docker logs "$MC" 2>&1 | grep -a -E '\[Scripting\].*(Error|error)|NOT placed' | grep -v Profiler | tail -10)
SERVER_UP=1; buildhash >"$HASHF"
[ -z "$errs" ] || { echo "$errs"; fail "test server - script errors in the log above: fix them"; }

stage bot
tools/worldkit/bot.sh start "$PORT" 2>&1 | tail -1 | grep -q joined || fail "bot - TestBot did not join (tools/worldkit/bot.sh start $PORT)"
tools/worldkit/mc.sh effect TestBot resistance 99999 255 true >/dev/null 2>&1
fi

stage selftest
out=$(timeout 300 tools/worldkit/dbg.sh selftest 2>&1); echo "$out" | grep -E 'FAIL|passed' | tail -15; echo "$out" | hints
bad=
echo "$out" | grep -qE ' passed, 0 failed' || bad="selftest - fix every FAIL line above (positions, barriers' start state, ids); first: $(echo "$out" | grep -m1 FAIL | cut -c1-160)"

[ -n "$nopt" ] && fail "${bad:+$bad; ALSO }playthrough - write $PT (play.sh helpers, expect after every step, summary at the end; see the header of tools/worldkit/play.sh); the world itself was checked above (selftest)"
stage "playthrough $PT (real triggers; takes minutes)"
out=$(timeout 2000 bash "$PT" 2>&1); echo "$out" | grep -v -E '^== (walk|press|stand|site|talk|tpto)' | tail -40; echo "$out" | hints
s=$(echo "$out" | grep -o 'playthrough: [0-9]* passed, [0-9]* failed' | tail -1)
[ -n "$s" ] || fail "${bad:+$bad; ALSO }playthrough - the script did not print its summary (call summary at the end)"
echo "$s" | grep -q ', 0 failed' || fail "${bad:+$bad; ALSO }playthrough - $s: the first FAIL ($(echo "$out" | grep -m1 '^FAIL' | cut -c1-140)) shows the step that does not work - see the HINT lines; fix the mechanic or the script, then verify again"
echo "$out" | grep -q 'PASS step is done' || fail "${bad:+$bad; ALSO }playthrough - all checks passed but the script never reaches the end of the story: add 'expect done' after the last step and make it pass"
[ -z "$bad" ] || fail "$bad"

stage "reset + selftest"
timeout 120 tools/worldkit/dbg.sh reset 2>&1 | tail -1; sleep 20
out=$(timeout 300 tools/worldkit/dbg.sh selftest 2>&1); echo "$out" | grep -E 'FAIL|passed' | tail -10
echo "$out" | grep -qE ' passed, 0 failed' || fail "reset - selftest fails after dbg reset: a barrier or block is not restored"

cleanup
echo; echo "VERIFY PASS"
