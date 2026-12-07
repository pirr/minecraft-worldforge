#!/usr/bin/env bash
# Switch which world the server runs. All worlds use the same ports, so only one runs at a time.
#   ./world.sh <id>      - start the world service <id> from docker-compose.yml (tools/worldkit/new-world.sh adds them)
#   ./world.sh stop      - stop every world
#   ./world.sh status    - show which one is running
set -euo pipefail
cd "$(dirname "$0")"
services() { docker compose --profile '*' config --services 2>/dev/null || true; }
case "${1:-status}" in
  status) docker ps --filter name=mc- --format '{{.Names}}: {{.Status}}' ;;
  stop) for s in $(services); do docker compose --profile '*' stop "$s" 2>/dev/null || true; done ;;
  *)
    want=$1
    services | grep -qx "$want" || { echo "usage: $0 status|stop|$(services | paste -sd'|')" >&2; exit 1; }
    for s in $(services); do [ "$s" = "$want" ] || docker compose --profile '*' stop "$s" 2>/dev/null || true; done
    docker compose --profile "$want" up -d "$want"
    echo "$want is starting. Consoles/PC: Play -> Friends -> LAN Games -> $(docker compose --profile '*' config --format json | jq -r --arg s "$want" '.services[$s].environment.SERVER_NAME')"
    ;;
esac
