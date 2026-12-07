#!/usr/bin/env bash
# Put a built world on the play server, so you (consoles, phones, PC on the same network) can play it.
#   pipeline/play-world.sh <run dir>     e.g. pipeline/play-world.sh runs/1207-0813-world-bremen
#   pipeline/play-world.sh stop          stop the play server (the world files stay in .wf/cache/play)
#   pipeline/play-world.sh status
# Its own workspace (.wf/work/play), cache and port (WF_PLAY_PORT, default 19742). One play world at a time:
# a new one replaces the previous. In Minecraft: Play -> Friends -> LAN Games -> "<Name>Test". Needs ~1.5 GB RAM.
set -euo pipefail
P=$(cd "$(dirname "$0")" && pwd); . "$P/lib/env.sh"
export TEST_PORT=$WF_PLAY_PORT WORLDKIT_CACHE=$WF_PLAY_CACHE
current() { docker ps -a --format '{{.Names}}' | grep -E '^mc-[a-z0-9]+play-test$' || true; }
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
wf_rm "$WORLDKIT_CACHE"
wf_fresh_workspace "$WF_PLAY_WS"
cd "$WF_PLAY_WS"
tools/worldkit/new-world.sh "$PID" "$NAME" "$PFX" >/dev/null
rm -rf "addon/${PID}_bp"; mkdir -p "addon/${PID}_bp"
tar -xzf "$T" -C "addon/${PID}_bp" --strip-components=2 "addon/${ID}_bp"
[ -n "$(tar -tzf "$T" | grep "^addon/${ID}_rp/" | head -1)" ] && { rm -rf "addon/${PID}_rp"; mkdir -p "addon/${PID}_rp"; tar -xzf "$T" -C "addon/${PID}_rp" --strip-components=2 "addon/${ID}_rp"; }
timeout 1200 tools/worldkit/testserver.sh start "$PID" --fresh | tail -2
echo "play server mc-${PID}-test is up: in Minecraft look for \"${NAME}Test\" under Play -> Friends -> LAN Games (port $TEST_PORT). Stop: ./wf play stop"
