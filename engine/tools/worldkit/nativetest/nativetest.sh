#!/usr/bin/env bash
# A throw-away server where simulated players (@minecraft/server-gametest) try vanilla mechanics in Adventure
# mode: can a player brush, open a vault, sneak past sculk... before a mechanic goes into 03-mechanics.md.
#   tools/worldkit/nativetest/nativetest.sh start          flat world "NativeTest", port 19642 (Beta APIs on)
#   tools/worldkit/nativetest/nativetest.sh run <test|all> run tests of nativetest_bp/scripts/main.js, print NT lines
#   tools/worldkit/nativetest/nativetest.sh cmd '<cmd>'    console command, prints the log lines it caused
#   tools/worldkit/nativetest/nativetest.sh reload         after editing main.js
#   tools/worldkit/nativetest/nativetest.sh stop           remove the container and its files
#   NT_PACK=<path to a world's _bp> ... start               also load a built world's pack (check the engine on it)
# Never touches project servers: its own container, port and files (~/.cache/worldkit-nativetest).
set -euo pipefail
cd "$(dirname "$0")"
HERE=$(pwd); IMAGE=itzg/minecraft-bedrock-server:latest; NAME=mc-nativetest; PORT=${NT_PORT:-19642}
DIR=$HOME/.cache/worldkit-nativetest/srv; LEVEL=NativeTest
donor=$(ls -d "$HOME"/.cache/worldkit/*/ | while read -r d; do [ -n "$(ls -d "$d"bedrock_server-* 2>/dev/null)" ] && echo "$d"; done | head -1)
logged() { [ "$(docker logs "$NAME" 2>&1 | grep -c -E "$1")" -ge "$2" ]; }
run_bds() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  local ver; ver=$(ls "$DIR" | sed -n 's/^bedrock_server-\([0-9.]*\)$/\1/p' | sort -V | tail -1)
  docker run -d --name "$NAME" --network host -it \
    -e EULA=TRUE -e VERSION="$ver" -e SERVER_NAME=NativeTest -e LEVEL_NAME=$LEVEL -e LEVEL_TYPE=FLAT \
    -e GAMEMODE=adventure -e DIFFICULTY=normal -e ALLOW_CHEATS=true -e ONLINE_MODE=false -e ENABLE_LAN_VISIBILITY=false \
    -e SERVER_PORT=$PORT -e SERVER_PORT_V6=$((PORT + 1)) -e SERVER_UDP_PORTS=$((PORT + 18))-$((PORT + 33)) \
    -e CONTENT_LOG_CONSOLE_OUTPUT_ENABLED=true -e CONTENT_LOG_LEVEL=info \
    -v "$DIR:/data" -v "$HERE/nativetest_bp:/data/behavior_packs/nativetest_bp:ro" \
    ${NT_PACK:+-v "$NT_PACK:/data/behavior_packs/$(basename "$NT_PACK"):ro"} "$IMAGE" >/dev/null
  for _ in $(seq 1 600); do logged 'Server started' 1 && return 0; sleep 1; done; echo "no start"; docker logs "$NAME" 2>&1 | tail -20; exit 1
}
case ${1:-} in
start)
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  [ -d "$DIR" ] && docker run --rm --entrypoint rm -v "$(dirname "$DIR"):/c" "$IMAGE" -rf /c/srv
  mkdir -p "$DIR"
  rsync -a --exclude 'worlds/' --exclude 'backup-*' --exclude 'behavior_packs/*_bp' --exclude 'resource_packs/*_rp' --exclude 'development_*' "$donor" "$DIR/"
  run_bds; docker exec "$NAME" send-command stop >/dev/null; sleep 5; docker rm -f "$NAME" >/dev/null
  # the world exists now: Beta APIs on, the pack on, start again
  docker run --rm --entrypoint sh -v "$DIR:/data" "$IMAGE" -c "chmod -R a+rwX /data/worlds" >/dev/null
  python3 "$HERE/nbtexp.py" "$DIR/worlds/$LEVEL/level.dat" gametest
  jq -s -c 'map({pack_id: .header.uuid, version: .header.version})' nativetest_bp/manifest.json ${NT_PACK:+"$NT_PACK/manifest.json"} >"$DIR/worlds/$LEVEL/world_behavior_packs.json"
  run_bds; sleep 3
  docker logs "$NAME" 2>&1 | grep -a -E 'NT |Scripting|error|ERROR|pack' | grep -v -i profiler | tail -10 ;;
run)
  n=$(docker logs "$NAME" 2>&1 | wc -l)
  docker exec "$NAME" send-command "scriptevent nt:run ${2:-all}" >/dev/null
  for _ in $(seq 1 "${NT_WAIT:-240}"); do docker logs "$NAME" 2>&1 | tail -n +"$((n + 1))" | grep -q "NT DONE" && break; sleep 1; done
  docker logs "$NAME" 2>&1 | tail -n +"$((n + 1))" | grep -a -E "NT |rror" | sed 's/^.*\(NT \)/\1/' ;;
cmd)
  n=$(docker logs "$NAME" 2>&1 | wc -l)
  docker exec "$NAME" send-command "${2:?command}" >/dev/null; sleep "${WAIT:-2}"
  docker logs "$NAME" 2>&1 | tail -n +"$((n + 1))" ;;
reload) n=$(docker logs "$NAME" 2>&1 | wc -l); docker exec "$NAME" send-command reload >/dev/null; sleep 4; docker logs "$NAME" 2>&1 | tail -n +"$((n + 1))" | grep -a -E "NT |rror" ;;
stop)
  docker rm -f "$NAME" >/dev/null 2>&1 && echo "removed $NAME" || echo "$NAME not running"
  [ -d "$DIR" ] && docker run --rm --entrypoint rm -v "$(dirname "$DIR"):/c" "$IMAGE" -rf /c/srv; true ;;
*) sed -n 2,8p "$0"; exit 1 ;;
esac
