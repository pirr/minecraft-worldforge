#!/usr/bin/env bash
# A headless test player (tools/expbot) that joins a test server, prints chat/titles/forms and answers
# every form with the first button. Drive it with console commands (see 09-testing.md).
#
#   tools/worldkit/bot.sh start [port] [name]    build if needed, join, wait until spawned (default 19242 TestBot)
#   tools/worldkit/bot.sh log [name] [lines]     what the bot saw: chat, titles, forms (default last 40)
#   tools/worldkit/bot.sh stop [name]
#
# Only for test servers: the bot joins in offline mode, which the test server allows.
set -euo pipefail
cd "$(dirname "$0")/../.."
CACHE=${WORLDKIT_CACHE:-$HOME/.cache/worldkit}
mkdir -p "$CACHE"
# the binary is named by its sources: a changed tools/expbot (2026-12-09: gophertunnel v1.64.0 for BDS 1.26.70 - the old
# cached binary said "client outdated" to the new server, and every playthrough failed on "bot did not join") builds anew
SRC_ID=$(cat tools/expbot/go.mod tools/expbot/go.sum tools/expbot/*.go 2>/dev/null | sha1sum | cut -c1-10)
BIN=$CACHE/expbot-$SRC_ID

build() {
  [ -x "$BIN" ] && return 0
  echo "building the bot (once per version of tools/expbot, needs Docker and internet)..."
  docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -e GOCACHE=/tmp/gocache -e GOPATH=/tmp/gopath -e GOFLAGS=-buildvcs=false \
    -v "$(pwd)/tools/expbot:/src:ro" -w /src golang:1.25 sh -c 'go build -o /tmp/expbot . && cat /tmp/expbot' >"$BIN.tmp"
  mv "$BIN.tmp" "$BIN"
  chmod +x "$BIN"
}

case "${1:-}" in
  start)
    port=${2:-${TEST_PORT:-19242}}
    name=${3:-TestBot}
    build
    if [ -f "$CACHE/bot-$name.pid" ] && kill -0 "$(cat "$CACHE/bot-$name.pid")" 2>/dev/null; then
      echo "$name is already running"
      exit 0
    fi
    setsid "$BIN" "http://127.0.0.1:$port" "$name" >"$CACHE/bot-$name.log" 2>&1 </dev/null &
    echo $! >"$CACHE/bot-$name.pid"
    for _ in $(seq 1 40); do
      if grep -q SPAWNED "$CACHE/bot-$name.log"; then
        echo "$name joined. Give it god mode: tools/worldkit/mc.sh -c <test container> effect $name resistance 99999 255 true"
        exit 0
      fi
      if grep -q -E 'dial:|spawn:' "$CACHE/bot-$name.log"; then break; fi
      sleep 0.5
    done
    echo "$name did not join:"
    tail -5 "$CACHE/bot-$name.log"
    echo "(\"connection refused\": the server's join port is closed. Run tools/worldkit/testserver.sh start <id> again,"
    echo " it checks the port and restarts the server if needed. Also check LAN visibility: testserver.sh status)"
    exit 1
    ;;
  log)
    name=${2:-TestBot}
    # the action bar (TITLE(4)) repeats every second: shown only with ACTIONBAR=1, repeats squeezed
    grep -a -E 'CHAT|TITLE|FORM|READ END' "$CACHE/bot-$name.log" | { [ "${ACTIONBAR:-0}" = 1 ] && cat || grep -a -v 'TITLE(4)'; } |
      sed -E 's/^[0-9/]+ [0-9:]+ //' | uniq | tail -n "${3:-40}"
    ;;
  stop)
    name=${2:-TestBot}
    if [ -f "$CACHE/bot-$name.pid" ]; then
      kill "$(cat "$CACHE/bot-$name.pid")" 2>/dev/null && echo "stopped $name" || echo "$name was not running"
      rm -f "$CACHE/bot-$name.pid"
    else
      echo "$name was not started by this script"
    fi
    ;;
  *) sed -n '2,10p' "$0"; exit 1 ;;
esac
