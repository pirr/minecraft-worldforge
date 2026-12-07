#!/usr/bin/env bash
# Run a pack's debug command (scriptevent <prefix>:dbg ...) and print what the script logged.
#
#   tools/worldkit/dbg.sh [-c container] [-p prefix] [-w seconds] [-u text] <debug command...>
#   tools/worldkit/dbg.sh step                     # current quest step
#   tools/worldkit/dbg.sh -w 8 col 164 0           # slow commands need a longer wait
#   tools/worldkit/dbg.sh -c mc-expedition-test selftest   # waits for "selftest: N passed, M failed"
#
# Container: -c or $MC (no default). Prefix $PREFIX or exp, wait up to 4 s.
# It returns as soon as the script has logged something and then stayed quiet for a moment,
# or, with -u, when a line containing <text> appears. selftest and reset wait for their last
# line by themselves (up to 5 minutes).
set -euo pipefail
C=${MC:-}
P=${PREFIX:-exp}
WAIT=4
UNTIL=""
while getopts "c:p:w:u:" o; do
  case $o in
    c) C=$OPTARG ;;
    p) P=$OPTARG ;;
    w) WAIT=$OPTARG ;;
    u) UNTIL=$OPTARG ;;
    *) sed -n '2,13p' "$0"; exit 1 ;;
  esac
done
shift $((OPTIND - 1))
[ $# -gt 0 ] || { sed -n '2,13p' "$0"; exit 1; }
[ -n "$C" ] || { echo "dbg.sh: no server given. Pass -c <container> (the test server is mc-<id>-test) or put MC=<container> in the same command line - every new shell forgets an earlier export." >&2; exit 2; }
if [ -z "$UNTIL" ]; then
  case $1 in
    selftest) UNTIL="selftest:" ;;
    reset) UNTIL="campaign reset done" ;;
  esac
  if [ -n "$UNTIL" ] && [ "$WAIT" = 4 ]; then WAIT=300; fi
fi

since=$(date -u +%Y-%m-%dT%H:%M:%S.%NZ)
docker exec "$C" send-command scriptevent "$P:dbg" "$*" >/dev/null
end=$(($(date +%s) + WAIT))
prev=""
quiet=0
while :; do
  sleep 0.5
  cur=$(docker logs --since "$since" "$C" 2>&1 | grep -a -E '\[Scripting\]|ERROR' || true)
  if [ -n "$UNTIL" ]; then
    prev=$cur
    grep -q -F -- "$UNTIL" <<<"$cur" && break
  elif [ -n "$cur" ] && [ "$cur" = "$prev" ]; then
    quiet=$((quiet + 1))
    [ $quiet -ge 3 ] && break
  else
    quiet=0
  fi
  prev=$cur
  [ "$(date +%s)" -ge "$end" ] && break
done
if [ -z "$prev" ]; then
  echo "(the script logged nothing within ${WAIT}s - is the prefix right? slow command? try -w 30)"
else
  echo "$prev" | sed -E 's/^\[[0-9-]+ [0-9:]+ (INFO|WARN|ERROR)\] //; s/^\[Scripting\] \[[^]]*\] //'
fi
