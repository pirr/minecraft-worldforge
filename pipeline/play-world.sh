#!/usr/bin/env bash
# Put a built world on the play server, so you (consoles, phones, PC on the same network) can play it.
#   pipeline/play-world.sh <run dir>     e.g. pipeline/play-world.sh runs/1207-0813-world-bremen
#   pipeline/play-world.sh stop          stop the play server (the world files stay in .wf/cache/play)
#   pipeline/play-world.sh status
# Its own workspace (.wf/work/play), cache and port (WF_PLAY_PORT, default 19742). One play world at a time:
# a new one replaces the previous, and takes the LAN from any other server (see lan_holder). In Minecraft: Play -> Friends -> LAN Games -> "<Name>Test". Needs ~1.5 GB RAM.
set -euo pipefail
P=$(cd "$(dirname "$0")" && pwd); . "$P/lib/env.sh"
export TEST_PORT=$WF_PLAY_PORT WORLDKIT_CACHE=$WF_PLAY_CACHE
current() { docker ps -a --format '{{.Names}}' | grep -E '^mc-[a-z0-9]+play-test$' || true; }
# LAN discovery: consoles find LAN games through UDP 7551, and on one machine only one server can hold it. The server
# that got it first is the only one consoles see (2026-12-07: a test server of another bench hid the play world).
lan_holder() {  # the container (or "pid N") that holds UDP 7551; empty when it is free
  local pid cid
  pid=$(ss -luanp 2>/dev/null | awk '$4 ~ /:7551$/' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true); [ -n "$pid" ] || return 0
  cid=$(grep -oE '[0-9a-f]{64}' "/proc/$pid/cgroup" 2>/dev/null | head -1 || true)
  if [ -n "$cid" ]; then docker ps --no-trunc --format '{{.ID}} {{.Names}}' | awk -v c="$cid" '$1==c {print $2}'; else echo "pid $pid"; fi
}
build_server() {  # the test server of a running ./wf build (stopping it would break the build)
  "$P/lib/bg.sh" running build 2>/dev/null || return 0
  awk '{print "mc-" $3 "-test"}' "$WF_HOME/jobs/build.cmd" 2>/dev/null
}
case "${1:?run dir | stop | status}" in
  stop) for c in $(current); do docker rm -f "$c" >/dev/null && echo "stopped $c"; done; exit 0;;
  status) for c in $(current); do echo "$c: $(docker inspect -f '{{.State.Status}}' "$c")"; done; [ -n "$(current)" ] || echo "no play server"; exit 0;;
esac
R=$(realpath "$1"); T="$R/world.tar.gz"; [ -f "$T" ] || { echo "no $T"; exit 1; }
grep -q '"PASS"' "$R/score.json" 2>/dev/null || echo "note: this world's verdict is $(python3 -c "import json;print(json.load(open('$R/score.json')).get('verdict'))" 2>/dev/null || echo unknown) (not PASS) - it may not be finishable"
avail=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 99999)
[ "$avail" -lt 1500 ] && [ -z "${FORCE:-}" ] && { echo "only ${avail} MB RAM free - try later, or FORCE=1"; exit 1; }
ID=$(tar -tzf "$T" | sed -n 's|^addon/\([a-z0-9]*\)_bp/$|\1|p' | head -1); [ -n "$ID" ] || { echo "no addon/<id>_bp in $T"; exit 1; }
PFX=$(tar -xzOf "$T" "addon/${ID}_bp/scripts/util.js" | sed -n 's/^export const PFX = "\([a-z0-9]*\)".*/\1/p'); NAME=$(tar -xzOf "$T" "addon/${ID}_bp/manifest.json" | jq -r .header.name | sed 's/ *[Bb][Pp]$//')
PID=${ID}play
for c in $(current); do docker rm -f "$c" >/dev/null; done
# the new world takes the LAN: the server holding discovery goes (stopped, not removed: docker start <name> brings it back)
h=$(lan_holder)
if [ -n "$h" ]; then
  if [ "$h" = "$(build_server)" ]; then echo "warning: LAN discovery is held by $h, the test server of the running build - consoles see it, not ${NAME}Test, until the build's check ends (then run this again)"
  elif [[ $h == pid* ]]; then echo "warning: LAN discovery is held by a program outside docker ($h) - consoles may not see ${NAME}Test"
  else docker stop "$h" >/dev/null && echo "stopped $h: it held LAN discovery (consoles see one server at a time); start it again: docker start $h"; fi
fi
wf_rm "$WORLDKIT_CACHE"
wf_fresh_workspace "$WF_PLAY_WS"
cd "$WF_PLAY_WS"
tools/worldkit/new-world.sh "$PID" "$NAME" "$PFX" >/dev/null
rm -rf "addon/${PID}_bp"; mkdir -p "addon/${PID}_bp"
tar -xzf "$T" -C "addon/${PID}_bp" --strip-components=2 "addon/${ID}_bp"
[ -n "$(tar -tzf "$T" | grep "^addon/${ID}_rp/" | head -1)" ] && { rm -rf "addon/${PID}_rp"; mkdir -p "addon/${PID}_rp"; tar -xzf "$T" -C "addon/${PID}_rp" --strip-components=2 "addon/${ID}_rp"; }
timeout 1200 tools/worldkit/testserver.sh start "$PID" --fresh | tail -2
h=$(lan_holder); [ "$h" = "mc-${PID}-test" ] || echo "WARNING: consoles will not see ${NAME}Test in LAN Games: discovery (UDP 7551) is held by ${h:-nobody}"
echo "play server mc-${PID}-test is up: in Minecraft look for \"${NAME}Test\" under Play -> Friends -> LAN Games (port $TEST_PORT). Stop: ./wf play stop"
