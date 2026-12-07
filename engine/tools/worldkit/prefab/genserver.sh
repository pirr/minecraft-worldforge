#!/usr/bin/env bash
# A throw-away server with a normally generated world, to cut buildings (prefabs) out of it.
#   tools/worldkit/prefab/genserver.sh start [seed]        new world (mc-prefab-gen, port 19442), prefabkit attached
#   tools/worldkit/prefab/genserver.sh cmd '<command>'     console command; prints the log lines it caused
#   tools/worldkit/prefab/genserver.sh stop                remove the container and its files
# Never touches the project's servers. Files: ~/.cache/worldkit-prefab/gen.
set -euo pipefail
cd "$(dirname "$0")/../../.."
ROOT=$(pwd); KIT=$ROOT/tools/worldkit/prefab/prefabkit_bp
IMAGE=itzg/minecraft-bedrock-server:latest; NAME=mc-prefab-gen; PORT=19442
DIR=$HOME/.cache/worldkit-prefab/gen; LEVEL=Gen
logged() { [ "$(docker logs "$NAME" 2>&1 | grep -c -E "$1")" -ge "$2" ]; }
case ${1:-} in
start)
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  [ -d "$DIR" ] && docker run --rm --entrypoint rm -v "$(dirname "$DIR"):/c" "$IMAGE" -rf /c/gen
  mkdir -p "$DIR/worlds/$LEVEL"
  donor=$(ls -d "$ROOT"/data*/ | head -1)
  rsync -a --exclude 'worlds/' --exclude 'backup-*' --exclude 'behavior_packs/*_bp' "$donor" "$DIR/"
  ver=$(ls "$DIR" | sed -n 's/^bedrock_server-\([0-9.]*\)$/\1/p' | sort -V | tail -1)
  jq -c '[{pack_id: .header.uuid, version: .header.version}]' "$KIT/manifest.json" >"$DIR/worlds/$LEVEL/world_behavior_packs.json"
  docker run -d --name "$NAME" --network host -it \
    -e EULA=TRUE -e VERSION="$ver" -e SERVER_NAME=PrefabGen -e LEVEL_NAME=$LEVEL -e LEVEL_TYPE=DEFAULT -e LEVEL_SEED="${2:-20261111}" \
    -e GAMEMODE=creative -e DIFFICULTY=peaceful -e ALLOW_CHEATS=true -e ONLINE_MODE=false -e ENABLE_LAN_VISIBILITY=false \
    -e SERVER_PORT=$PORT -e SERVER_PORT_V6=$((PORT + 1)) -e SERVER_UDP_PORTS=$((PORT + 18))-$((PORT + 33)) \
    -e CONTENT_LOG_CONSOLE_OUTPUT_ENABLED=true -e CONTENT_LOG_LEVEL=info \
    -v "$DIR:/data" -v "$KIT:/data/behavior_packs/prefabkit_bp:ro" "$IMAGE" >/dev/null
  for _ in $(seq 1 600); do logged 'Server started' 1 && break; sleep 1; done
  docker logs "$NAME" 2>&1 | grep -a -E '\[pfk\]|Server started|ERROR' | tail -3 ;;
cmd)
  n=$(docker logs "$NAME" 2>&1 | wc -l)
  docker exec "$NAME" send-command "${2:?command}" >/dev/null
  sleep "${WAIT:-3}"
  docker logs "$NAME" 2>&1 | tail -n +"$((n + 1))" ;;
stop)
  docker rm -f "$NAME" >/dev/null 2>&1 && echo "removed $NAME" || echo "$NAME not running"
  [ -d "$DIR" ] && docker run --rm --entrypoint rm -v "$(dirname "$DIR"):/c" "$IMAGE" -rf /c/gen; true ;;
*) sed -n 2,6p "$0"; exit 1 ;;
esac
