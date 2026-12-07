#!/usr/bin/env bash
# A throw-away server to check custom mobs (resource pack + behavior pack) on the consoles.
#   tools/worldkit/mobtest/mobtest.sh start        flat creative world "MobTest" (LAN), port 19542, packs required
#   tools/worldkit/mobtest/mobtest.sh cmd '<cmd>'  console command, prints the log lines it caused
#   tools/worldkit/mobtest/mobtest.sh stop         remove the container and its files
# Consoles: Play -> Friends -> LAN Games -> MobTest (accept the pack download). Never touches project servers.
# LAN discovery (UDP 7551) reaches only one server on this host: while a live server runs, consoles don't list
# MobTest. With rootful docker, LANIP=<free address> LANSUBNET=... LANGW=... LANIF=<interface> gives it its own LAN address (macvlan).
set -euo pipefail
cd "$(dirname "$0")"
HERE=$(pwd); ROOT=$(cd ../../.. && pwd)
IMAGE=itzg/minecraft-bedrock-server:latest; NAME=mc-mobtest; LANIP=${LANIP:-}
if [ -n "$LANIP" ]; then PORT=19132; NET=(--network mc-lan --ip "$LANIP"); else PORT=19542; NET=(--network host); fi
DIR=$HOME/.cache/worldkit-mobtest/srv; LEVEL=MobTest
logged() { [ "$(docker logs "$NAME" 2>&1 | grep -c -E "$1")" -ge "$2" ]; }
case ${1:-} in
start)
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  [ -d "$DIR" ] && docker run --rm --entrypoint rm -v "$(dirname "$DIR"):/c" "$IMAGE" -rf /c/srv
  mkdir -p "$DIR/worlds/$LEVEL"
  donor=$(ls -d "$ROOT"/data*/ | head -1)
  rsync -a --exclude 'worlds/' --exclude 'backup-*' --exclude 'behavior_packs/*_bp' --exclude 'resource_packs/*_rp' "$donor" "$DIR/"
  ver=$(ls "$DIR" | sed -n 's/^bedrock_server-\([0-9.]*\)$/\1/p' | sort -V | tail -1)
  jq -c '[{pack_id: .header.uuid, version: .header.version}]' mobtest_bp/manifest.json >"$DIR/worlds/$LEVEL/world_behavior_packs.json"
  jq -c '[{pack_id: .header.uuid, version: .header.version}]' mobtest_rp/manifest.json >"$DIR/worlds/$LEVEL/world_resource_packs.json"
  if [ -n "$LANIP" ] && ! docker network inspect mc-lan >/dev/null 2>&1; then
    docker network create -d macvlan --subnet="${LANSUBNET:?set LANSUBNET, e.g. 192.168.1.0/24}" --gateway="${LANGW:?set LANGW}" -o parent="${LANIF:?set LANIF (network interface)}" mc-lan >/dev/null
  fi
  docker run -d --name "$NAME" "${NET[@]}" -it \
    -e EULA=TRUE -e VERSION="$ver" -e SERVER_NAME=MobTest -e LEVEL_NAME=$LEVEL -e LEVEL_TYPE=FLAT \
    -e GAMEMODE=creative -e FORCE_GAMEMODE=true -e DIFFICULTY=peaceful -e ALLOW_CHEATS=true -e ONLINE_MODE=false \
    -e DEFAULT_PLAYER_PERMISSION_LEVEL=operator -e TEXTUREPACK_REQUIRED=true -e ENABLE_LAN_VISIBILITY=true \
    -e SERVER_PORT=$PORT -e SERVER_PORT_V6=$((PORT + 1)) -e SERVER_UDP_PORTS=$((PORT + 18))-$((PORT + 33)) \
    -e CONTENT_LOG_CONSOLE_OUTPUT_ENABLED=true -e CONTENT_LOG_LEVEL=info \
    -v "$DIR:/data" -v "$HERE/mobtest_bp:/data/behavior_packs/mobtest_bp:ro" -v "$HERE/mobtest_rp:/data/resource_packs/mobtest_rp:ro" \
    "$IMAGE" >/dev/null
  for _ in $(seq 1 600); do logged 'Server started' 1 && break; sleep 1; done
  docker logs "$NAME" 2>&1 | grep -a -i -E 'pack|error|Server started' | grep -v -i 'profiler' | tail -8 ;;
cmd)
  n=$(docker logs "$NAME" 2>&1 | wc -l)
  docker exec "$NAME" send-command "${2:?command}" >/dev/null
  sleep "${WAIT:-2}"
  docker logs "$NAME" 2>&1 | tail -n +"$((n + 1))" ;;
stop)
  docker rm -f "$NAME" >/dev/null 2>&1 && echo "removed $NAME" || echo "$NAME not running"
  [ -d "$DIR" ] && docker run --rm --entrypoint rm -v "$(dirname "$DIR"):/c" "$IMAGE" -rf /c/srv
  docker network rm mc-lan >/dev/null 2>&1 && echo "removed network mc-lan"; true ;;
*) sed -n 2,6p "$0"; exit 1 ;;
esac
