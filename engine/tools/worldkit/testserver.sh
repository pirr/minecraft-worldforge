#!/usr/bin/env bash
# A throw-away copy of a world on other ports, for testing without touching the live server.
#
#   tools/worldkit/testserver.sh start <service> [--fresh]   copy the world (or start a brand-new one) and run it
#   tools/worldkit/testserver.sh stop <service>              stop and remove the test container (files stay)
#   tools/worldkit/testserver.sh clean <service>             delete the test copy's files
#   tools/worldkit/testserver.sh status
#
# <service> is the world's service name in docker-compose.yml (for example: expedition).
# Test container: mc-<service>-test on port 19242 (TEST_PORT). Files: ~/.cache/worldkit/<service>/.
# LAN visibility stays ON: without it BDS opens no port for the bot. Consoles on the LAN may see
# "<Name>Test" while it runs - that is fine, just don't join it.
# The pack folder is mounted read-only from the repo, so after editing scripts run:
#   tools/worldkit/mc.sh -c mc-<service>-test reload
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
CACHE=${WORLDKIT_CACHE:-$HOME/.cache/worldkit}
PORT=${TEST_PORT:-19242}
IMAGE=itzg/minecraft-bedrock-server:latest
usage() { sed -n '2,15p' "$0"; exit 1; }
svc_json() { docker compose --profile '*' config --format json | jq -e --arg s "$1" '.services[$s]'; }

# a test container of this name that another workspace runs (another worldforge tree builds the same world id: 2026-12-09 the
# main tree's test of khavro removed the reference queue's khavro server three times mid-build) is not ours to remove
ours() {
  local src
  src=$(docker inspect "mc-$1-test" --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' 2>/dev/null) || return 0
  [ -z "$src" ] || [ "$src" = "$CACHE/$1" ] || [ "${TESTSERVER_FORCE:-0}" = 1 ] && return 0
  echo "mc-$1-test belongs to another workspace (its world is $src, this one's is $CACHE/$1) - not touching it. Another" >&2
  echo "worldforge tree is testing world '$1' right now: use another world id here, or wait (TESTSERVER_FORCE=1 overrides)." >&2
  exit 3
}
# the TCP port where BDS answers new players (NetherNet signalling); the bot joins through it
port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; }
# waits until the container has logged "ready" at least $2 times
wait_ready() {
  local name=$1 n=$2 t=${TEST_TIMEOUT:-900}
  for _ in $(seq 1 "$t"); do
    [ "$(docker logs "$name" 2>&1 | grep -c -E '\] ready\s*$')" -ge "$n" ] && return 0
    # the pack's main module failed to load: no "ready" will ever come - say why at once, not after $t seconds
    # (2026-12-08 sadko: a SyntaxError in mechanics.js at second 1, then 15 minutes of waiting and "no 'ready' after 900s")
    if docker logs "$name" 2>&1 | grep -a -q -E 'Plugin \[.*\] - \[main\.js\] ran with error'; then
      echo "the pack's scripts do not load - script errors:"
      docker logs "$name" 2>&1 | grep -aE '\[Scripting\].*([Ee]rror)' | grep -v Profiler | sed 's/^\[[^]]*\] *//' | sort -u | head -4
      exit 1
    fi
    if ! docker ps -q --filter "name=^$name\$" | grep -q .; then
      echo "the container stopped - docker logs $name | tail -40"
      exit 1
    fi
    sleep 1
  done
  echo "no 'ready' after ${t}s - look at: docker logs $name 2>&1 | tail -40"
  exit 1
}

start() {
  local svc=$1 fresh=${2:-} js
  js=$(svc_json "$svc") || { echo "no service '$svc' in docker-compose.yml"; exit 1; }
  local name=mc-$svc-test dir=$CACHE/$svc data pack packdir level ver
  data=$(jq -r '.volumes[] | select(.target=="/data") | .source' <<<"$js")
  pack=$(jq -r '.volumes[] | select(.target|startswith("/data/behavior_packs/")) | .source' <<<"$js")
  packdir=$(jq -r '.volumes[] | select(.target|startswith("/data/behavior_packs/")) | .target' <<<"$js")
  # the world's resource pack (custom mobs, tools/worldkit/mob.mjs), if it has one
  local rp rpdir rpmount=()
  rp=$(jq -r '[.volumes[] | select(.target|startswith("/data/resource_packs/")) | .source][0] // empty' <<<"$js")
  rpdir=$(jq -r '[.volumes[] | select(.target|startswith("/data/resource_packs/")) | .target][0] // empty' <<<"$js")
  [ -n "$rp" ] && rpmount=(-v "$rp:$rpdir:ro")
  level=$(jq -r '.environment.LEVEL_NAME' <<<"$js")
  ours "$svc"
  docker rm -f "$name" >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do port_open || break; sleep 1; done # let the old server let go of the port
  clean "$svc" >/dev/null
  mkdir -p "$dir"
  if [ "$fresh" = "--fresh" ] || [ ! -d "$data/worlds/$level/db" ]; then
    echo "fresh world '$level'"
    # server files from an existing world folder (saves the download), without its worlds
    local donor
    donor=$(ls -d "$ROOT"/data*/ 2>/dev/null | head -1 || true)
    [ -n "$donor" ] && rsync -a --exclude 'worlds/' --exclude 'backup-*' --exclude 'behavior_packs/*_bp' --exclude 'resource_packs/*_rp' "$donor" "$dir/"
    mkdir -p "$dir/worlds/$level"
    jq -c '[{pack_id: .header.uuid, version: .header.version}]' "$pack/manifest.json" >"$dir/worlds/$level/world_behavior_packs.json"
    [ -n "$rp" ] && jq -c '[{pack_id: .header.uuid, version: .header.version}]' "$rp/manifest.json" >"$dir/worlds/$level/world_resource_packs.json"
  else
    echo "copy of $data"
    rsync -a --exclude 'backup-*' --exclude 'behavior_packs/*_bp' --exclude 'resource_packs/*_rp' "$data/" "$dir/"
    [ -n "$rp" ] && jq -c '[{pack_id: .header.uuid, version: .header.version}]' "$rp/manifest.json" >"$dir/worlds/$level/world_resource_packs.json"
  fi
  ver=$(ls "$dir" | sed -n 's/^bedrock_server-\([0-9.]*\)$/\1/p' | sort -V | tail -1)
  local envs=()
  while IFS= read -r kv; do envs+=(-e "$kv"); done < <(jq -r '.environment | to_entries[] | "\(.key)=\(.value)"' <<<"$js")
  envs+=(-e "SERVER_PORT=$PORT" -e "SERVER_PORT_V6=$((PORT + 1))" -e "SERVER_UDP_PORTS=$((PORT + 18))-$((PORT + 33))")
  envs+=(-e "ENABLE_LAN_VISIBILITY=true" -e "SERVER_NAME=${level}Test")
  [ -n "$ver" ] && envs+=(-e "VERSION=$ver") # use the server binary we already have
  # v7 (2026-12-07): another container on the same port answers the bot instead of this one (a leftover test server
  # held 19642 for 11 hours and the bot played the wrong world) - refuse instead
  local c p
  for c in $(docker ps --format '{{.Names}}'); do
    [ "$c" = "$name" ] && continue
    p=$(docker inspect "$c" --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null | sed -n 's/^SERVER_PORT=//p')
    [ "$p" = "$PORT" ] && { echo "port $PORT is already used by container $c - stop it first (or use another TEST_PORT)"; exit 1; }
  done
  docker run -d --name "$name" --network host -it "${envs[@]}" -v "$dir:/data" -v "$pack:$packdir:ro" "${rpmount[@]}" "$IMAGE" >/dev/null
  echo "started $name on port $PORT - waiting for the pack to log 'ready' (a fresh world needs a few minutes)"
  wait_ready "$name" 1
  # A server re-created right after the old one sometimes never opens its join port, so the bot
  # gets "connection refused". One restart fixes it.
  local ok=""
  for _ in $(seq 1 15); do port_open && { ok=1; break; }; sleep 1; done
  if [ -z "$ok" ]; then
    echo "join port $PORT did not open - restarting $name once"
    local nr; nr=$(docker logs "$name" 2>&1 | grep -c -E '\] ready\s*$')
    docker restart "$name" >/dev/null
    wait_ready "$name" $((nr + 1))
    for _ in $(seq 1 30); do port_open && { ok=1; break; }; sleep 1; done
    [ -n "$ok" ] || { echo "join port $PORT still closed - the bot can't join; docker logs $name | tail -40"; exit 1; }
  fi
  echo "ready, join port $PORT open. Next: tools/worldkit/bot.sh start $PORT    commands: tools/worldkit/dbg.sh -c $name ..."
}
stop() {
  ours "$1"
  docker rm -f "mc-$1-test" >/dev/null 2>&1 && echo "removed mc-$1-test" || echo "mc-$1-test was not running"
}
clean() {
  # the server writes files as root, so delete them from inside a container
  [ -d "$CACHE/$1" ] || return 0
  docker run --rm --entrypoint rm -v "$CACHE:/c" "$IMAGE" -rf "/c/$1"
  echo "deleted $CACHE/$1"
}

case "${1:-}" in
  start) [ $# -ge 2 ] || usage; start "$2" "${3:-}" ;;
  stop) [ $# -ge 2 ] || usage; stop "$2" ;;
  clean) [ $# -ge 2 ] || usage; ours "$2"; docker rm -f "mc-$2-test" >/dev/null 2>&1 || true; clean "$2" ;;
  status) docker ps --filter name=-test --format '{{.Names}}: {{.Status}}' ;;
  *) usage ;;
esac
