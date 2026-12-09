#!/usr/bin/env bash
# Helpers for a playthrough script of a template world (09-testing.md, level 3). Real triggers only.
# v6: every move (site, tpto, stand, walk) takes the time a player needs to walk there (4.3 blocks/s), so a timed
# mechanic is tested as players meet it; arrow counts only when the bot stands 8+ blocks from the target (like a player
# shooting from the shore); lint checks that every walk/tpto/stand target is a spot players can walk to.
# Write your script like this and run it while the test server and the bot are up:
#
#   #!/usr/bin/env bash
#   . tools/worldkit/play.sh mc-<id>-test <prefix>
#   # (this one plays the template's sample world; it passes 9/9)
#   expect 0.0
#   talk guide;            expect 0.1     # the bot presses the NPC's first button
#   site bells; press bell0; press bell1; press bell2;   expect 0.2
#   winfight;              expect 1.0
#   site camp1;            expect 1.1     # a reach step: standing in the camp is the real trigger
#   talk owl;              expect 1.1     # the first button of the riddle is a wrong answer
#   answer owl 1;          expect 1.2     # the second button of a talk step with choices
#   stand 182 -51 -30;     expect 1.3     # a plate checked by position: the bot stands on it
#   site grove; winfight;  expect done
#   summary
#
#   talk <npc>             open the NPC as the bot (first button = the talk step, or the first offer); the bot must
#                          stand within 5 blocks of it (TALK_R), as a player would - else FAIL
#   answer <npc> <n>       press button n (0 = first) of the NPC's talk step with choices
#   press <fixture id>     the fixture's real handler (a lever is flipped first, like a pull);
#                          the bot must be near it: site / walk / tpto first
#   site <site id>         move the bot to a site centre (waits the walking time after it)
#   walk <x> <y> <z> [bot] move a bot there AFTER waiting the time a player needs to walk there
#                          (distance / 4.3 blocks per second). Use it for every timed mechanic
#                          (a window, a countdown, a race): tpto would hide that it is too short.
#   tpto <x> <y> <z> [bot] move there (v6: waits the walking time too; bot: TestBot or a second bot, e.g. Bot2)
#   stand <x> <y> <z> [bot] stand on a block's top for 3 s (plates checked by position, zones)
#   arrow <x> <y> <z>      drop an arrow on a target block from 28 blocks up; the bot must stand 8+ blocks away
#                          (walk to the shore first), else it is a FAIL
#   winfight               kill fight monsters until the step changes (max ~90 s)
#   expect <ch.st|done>    check the current step; prints PASS/FAIL and counts
#   step                   print the current step
# A second player for co-op steps: tools/worldkit/bot.sh start $TEST_PORT Bot2 (your test port; never another port), then pass Bot2 as [bot].
C=${1:?usage: . tools/worldkit/play.sh mc-<id>-test <prefix>}
X=${2:?usage: . tools/worldkit/play.sh mc-<id>-test <prefix>}
WK=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PASSES=0
FAILS=0
mcq() { docker exec "$C" send-command "$@" >/dev/null; }
# the centre of a block: x + 0.5 (for x = -30 that is -29.5, not -30.5)
mid() { awk -v v="$1" 'BEGIN { printf "%.1f", v + 0.5 }'; }
dbgq() { "$WK/dbg.sh" -c "$C" -p "$X" "$@"; }
step() { dbgq step | tail -1; }
key() { local s; s=$(step); if grep -q "done true" <<<"$s"; then echo done; else grep -o "step [0-9]*\.[0-9]*" <<<"$s" | cut -d' ' -f2; fi; }
# expect <c.s|done> or expect <c.s>..<c.s|done>: the story is at that step, or anywhere in the range (both ends included;
# the staged builder expects a range: talk steps between two plan steps may be done by either step's fragment -
# 2026-12-08 khavro, terem, bremen: "expected step 0.1, but it is 0.2" when the bot also did the talk that follows)
expect() {
  local k
  k=$(key)
  if [ "$k" = "$1" ] || { [[ "$1" == *..* ]] && python3 -c '
import sys
v = lambda s: (1e9, 0) if s == "done" else tuple(int(x) for x in s.split("."))
lo, hi = sys.argv[2].split("..")
try: sys.exit(0 if v(lo) <= v(sys.argv[1]) <= v(hi) else 1)
except ValueError: sys.exit(1)' "$k" "$1"; }; then PASSES=$((PASSES + 1)); echo "PASS step is $k (expected $1)"; else FAILS=$((FAILS + 1)); echo "FAIL expected step $1, but it is $k ($(step))"; fi
}
# talk <npc>: as a player does - only next to the NPC (2026-12-07 teremok: the bot talked from the porch to a frog inside
# the closed terem; a player could never reach her and the riddle step could not be done). The NPC must be within
# TALK_R blocks (default 5) of TestBot: stand next to it first.
talk() {
  local o
  echo "== talk $1"
  o=$("$WK/mc.sh" -c "$C" "execute as TestBot at @s if entity @e[tag=${X}_npc_$1,r=${TALK_R:-5}]" 2>&1 | tail -1)
  if grep -q "test failed" <<<"$o"; then
    FAILS=$((FAILS + 1))
    echo "FAIL talk $1: TestBot is not within ${TALK_R:-5} blocks of $1 - players talk face to face: stand next to the NPC first (and if players can't get there, move the NPC)"
    return 0
  fi
  grep -q "test passed" <<<"$o" || echo "note: could not check the distance to $1 ($o)"
  mcq execute as TestBot run scriptevent "$X:npc" "$1"; sleep 3
}
answer() { echo "== answer $1 $2"; dbgq answer "$1" "$2"; sleep 1; }
site() {
  local before after secs
  before=$(pos)
  dbgq tp "$1" >/dev/null
  after=$(pos)
  secs=$(awk -v f="$before" -v t="$after" 'BEGIN { if (f == "" || t == "") { print 3; exit } split(f, a, " "); split(t, b, " "); printf "%.0f", sqrt((a[1] - b[1])^2 + (a[2] - b[2])^2) / 4.3 }')
  echo "== site $1 (${secs} s walking)"
  sleep "$secs"; sleep 1
}
tpto() { local secs; secs=$(walksecs "$1" "$3" "${4:-TestBot}"); echo "== tpto ${4:-TestBot} $1 $2 $3 (${secs} s walking)"; sleep "$secs"; mcq tp "${4:-TestBot}" "$1" "$2" "$3"; sleep 2; }
stand() { local secs; secs=$(walksecs "$1" "$3" "${4:-TestBot}"); echo "== stand on $1 $2 $3 ${4:-} (${secs} s walking)"; sleep "$secs"; mcq tp "${4:-TestBot}" "$(mid "$1")" "$2" "$(mid "$3")"; sleep 3; }
# where a bot is: "x z"
pos() {
  "$WK/mc.sh" -c "$C" querytarget "${1:-TestBot}" 2>/dev/null |
    node -e 'const s=require("fs").readFileSync(0,"utf8");try{const p=JSON.parse(s.slice(s.indexOf("["))).at(0).position;console.log(p.x.toFixed(1),p.z.toFixed(1))}catch{}'
}
# seconds a player needs from the bot's place to x z (v6)
walksecs() {
  local from
  # only TestBot pays: a second bot stands in for a teammate who walks at the same time
  [ "${3:-TestBot}" = TestBot ] || { echo 0; return; }
  from=$(pos "${3:-TestBot}")
  [ -n "$from" ] || { echo 5; return; }
  awk -v f="$from" -v x="$1" -v z="$2" 'BEGIN { split(f, a, " "); d = sqrt((x - a[1])^2 + (z - a[2])^2); printf "%.0f", d / 4.3 }'
}
walk() {
  local b=${4:-TestBot} from secs
  from=$(pos "$b")
  if [ -n "$from" ]; then
    secs=$(awk -v f="$from" -v x="$1" -v z="$3" 'BEGIN { split(f, a, " "); d = sqrt((x - a[1])^2 + (z - a[2])^2); printf "%.0f", d / 4.3 }')
  else
    secs=5
  fi
  echo "== walk $b to $1 $2 $3 (${secs} s)"
  sleep "$secs"
  mcq tp "$b" "$(mid "$1")" "$2" "$(mid "$3")"
  sleep 1
}
press() {
  local out
  out=$(dbgq press "$1" | tail -1)
  echo "== $out"
  sleep 1
}
arrow() {
  local from d
  from=$(pos)
  d=$(awk -v f="$from" -v x="$1" -v z="$3" 'BEGIN { if (f == "") { print 99; exit } split(f, a, " "); printf "%.0f", sqrt((x + 0.5 - a[1])^2 + (z + 0.5 - a[2])^2) }')
  if [ "$d" -lt 8 ]; then
    FAILS=$((FAILS + 1)); echo "FAIL arrow at $1 $2 $3: the bot stands $d blocks from the target - a player shoots from 8+ blocks (walk to the shore first)"; return
  fi
  # the arrow falls on the target from above: under a roof (a pot inside a hollow or a house) it would hit the roof
  # (2026-12-09 wordless koschei: five arrows at five pots inside the hollow, none counted, nothing said why). Drop it from
  # just under the first block over the target.
  local top roof
  top=$(($2 + 28))
  local colq; colq=$(dbgq -w 15 col "$1" "$3" 2>/dev/null | grep "col $1 $3:" | tail -1)
  roof=$(tr ' ' '\n' <<<"$colq" | awk -F: -v y="$2" '$1 ~ /^-?[0-9]+$/ && $1 + 0 > y + 0 && $1 + 0 <= y + 28 && $2 !~ /^(air|light_block|structure_void|decorated_pot|target)$/ { print $1; exit }')
  if [ -n "$roof" ]; then
    if [ "$roof" -le $(($2 + 1)) ]; then echo "FAIL arrow at $1 $2 $3: $(tr ' ' '\n' <<<"$colq" | grep "^$roof:") lies right on the target - no arrow reaches it from above or the side; leave 2 free blocks over a pot or target"; FAILS=$((FAILS + 1)); return; fi
    top=$((roof - 1)); echo "   (a roof at y $roof over the target: the arrow drops from y $top)"
  fi
  echo "== arrow at $1 $2 $3 (bot $d blocks away)"; mcq kill @e[type=arrow]; mcq summon arrow "$(mid "$1")" "$top" "$(mid "$3")"; sleep 4
}
winfight() {
  local before now
  before=$(key)
  for _ in $(seq 1 30); do
    dbgq win >/dev/null
    sleep 3
    now=$(key)
    [ "$now" != "$before" ] && break
  done
  now=$(key); echo "== fight: step $before -> $now"
  if [ "$now" = "$before" ]; then  # say why (2026-12-06: a fight that never started looked like "expected 0.6 but it is 0.5")
    local st mobs; st=$(step); mobs=$(dbgq mobs | tail -1)
    echo "WINFIGHT: step $before did not change after ~90 s of killing. Fights started so far: $(grep -o 'fights .*' <<<"$st" | cut -c8-)."
    echo "  monsters now: $mobs | bot at $(pos)"
    echo "  If this step's fight is not in that list, it never STARTED: check its FIGHTS trigger (step/manual/side) and that the bot"
    echo "  stands within radius of the fight's center (plain blocks) - 'tools/worldkit/dbg.sh fight <id>' prints its state."
    echo "  If it started but the step stays: the step must be { type: \"fight\", fight: \"<id>\" } (or the flag set when the fight is won)."
  fi
}
summary() {
  echo "playthrough: $PASSES passed, $FAILS failed"
  echo "script errors in the log (none is good):"
  docker logs "$C" 2>&1 | grep -a -E "player tick|mechanic [A-Za-z0-9_]+:|start failed|structure at x=|NOT placed|debug .*:|ERROR" |
    grep -v -E "No targets matched selector|Profiler" | tail -10 || true
}
mcq effect TestBot resistance 99999 255 true
mcq effect TestBot saturation 99999 255 true
