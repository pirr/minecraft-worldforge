#!/usr/bin/env bash
# Run a console command on a world's server and print the server's answer.
#
#   tools/worldkit/mc.sh [-c container] [-w seconds] <command...>
#   tools/worldkit/mc.sh -c mc-expedition list
#   tools/worldkit/mc.sh -c mc-expedition querytarget SomePlayer      # y in the answer is EYE level (feet = y - 1.62)
#   tools/worldkit/mc.sh -c mc-expedition 'fill 1 -60 1 3 -58 3 air'  # quote commands with [ ] or @e
#
# Debug commands of a pack (scriptevent <prefix>:dbg ...) are easier with dbg.sh.
# Container: -c or $MC (no default). Waits up to 3 s (-w) for the answer.
set -euo pipefail
C=${MC:-}
WAIT=3
while getopts "c:w:" o; do
  case $o in
    c) C=$OPTARG ;;
    w) WAIT=$OPTARG ;;
    *) sed -n '2,12p' "$0"; exit 1 ;;
  esac
done
shift $((OPTIND - 1))
[ $# -gt 0 ] || { sed -n '2,12p' "$0"; exit 1; }
[ -n "$C" ] || { echo "mc.sh: no server given. Pass -c <container> (the test server is mc-<id>-test) or put MC=<container> in the same command line - every new shell forgets an earlier export." >&2; exit 2; }

since=$(date -u +%Y-%m-%dT%H:%M:%S.%NZ)
docker exec "$C" send-command "$*" >/dev/null
end=$(($(date +%s) + WAIT))
prev=""
while :; do
  sleep 0.4
  cur=$(docker logs --since "$since" "$C" 2>&1 | grep -v -E '^\s*$' || true)
  # stop once the answer has stopped growing, or at the time limit
  if [ -n "$cur" ] && [ "$cur" = "$prev" ]; then break; fi
  prev=$cur
  [ "$(date +%s)" -ge "$end" ] && break
done
if [ -z "$prev" ]; then
  echo "(no answer within ${WAIT}s - for slow commands use -w 30)"
else
  echo "$prev" | sed -E 's/^\[[0-9-]+ [0-9:]+ (INFO|WARN|ERROR)\] //; s/^\[Scripting\] \[[^]]*\] //'
fi
