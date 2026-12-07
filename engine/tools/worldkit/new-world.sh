#!/usr/bin/env bash
# Starts a new story world from the clean template (tools/worldkit/template): the engine plus a
# small working sample in the four content files (map.js, structures.js, story.js, mechanics.js),
# new UUIDs, your prefix and name, a docker-compose service, and the pack attached to the new world.
# Replace the sample content; never edit the engine files (lint compares them with the template).
#
#   tools/worldkit/new-world.sh <id> "<Name>" <prefix>
#   tools/worldkit/new-world.sh frost "Frostvale" frv
#
#   <id>      lowercase letters/digits: service name, pack folder addon/<id>_bp, data folder data-<id>
#   <Name>    world name on the LAN list and in logs (letters, digits, spaces)
#   <prefix>  2-4 lowercase letters: tags, dynamic properties and script events start with it
set -euo pipefail
cd "$(dirname "$0")/../.."
usage() { sed -n "2,13p" "$0"; exit 1; }
[ $# -eq 3 ] || usage
id=$1 name=$2 p=$3
[[ $id =~ ^[a-z][a-z0-9]{1,20}$ ]] || { echo "bad <id>: $id"; exit 1; }
[[ $name =~ ^[A-Za-z0-9][A-Za-z0-9\ ]{1,30}$ ]] || { echo "bad <Name>: $name"; exit 1; }
[[ $p =~ ^[a-z]{2,4}$ ]] || { echo "bad <prefix>: $p"; exit 1; }
[ "$p" != exp ] || { echo "prefix exp belongs to Expedition - choose another"; exit 1; }
[ "$p" != tpl ] || { echo "prefix tpl belongs to the template - choose another"; exit 1; }
dst=addon/${id}_bp
[ ! -e "$dst" ] || { echo "$dst already exists"; exit 1; }
if docker compose --profile '*' config --services | grep -qx "$id"; then echo "service $id already in docker-compose.yml"; exit 1; fi

node tools/worldkit/template.mjs "$dst" "$id" "$name" "$p" || { rm -rf "$dst"; echo "template failed - nothing created"; exit 1; }

# an empty workspace has "services: {}" - turn it into a block mapping before appending
sed -i 's/^services: {}$/services:/' docker-compose.yml
cat >>docker-compose.yml <<EOF

  # Story world "$name" (created by tools/worldkit/new-world.sh). Switch with ./world.sh $id
  $id:
    image: itzg/minecraft-bedrock-server:latest
    container_name: mc-$id
    profiles: ["$id"]
    restart: unless-stopped
    network_mode: host
    stdin_open: true
    tty: true
    healthcheck:
      disable: true
    environment:
      EULA: "TRUE"
      VERSION: "LATEST"
      SERVER_NAME: "$name"
      LEVEL_NAME: "$name"
      LEVEL_TYPE: "FLAT"
      GAMEMODE: "adventure"
      FORCE_GAMEMODE: "true"
      DIFFICULTY: "normal"
      ALLOW_CHEATS: "false"
      ONLINE_MODE: "false"
      ALLOW_LIST: "false"
      MAX_PLAYERS: "8"
      DEFAULT_PLAYER_PERMISSION_LEVEL: "member"
      ENABLE_LAN_VISIBILITY: "true"
      SERVER_PORT: "19132"
      SERVER_PORT_V6: "19133"
      SERVER_UDP_PORTS: "19140-19155"
      CONTENT_LOG_CONSOLE_OUTPUT_ENABLED: "true"
      CONTENT_LOG_LEVEL: "info"
    volumes:
      - ./data-$id:/data
      - ./$dst:/data/behavior_packs/${id}_bp:ro
EOF

# attach the pack to the (not yet created) world: BDS builds the world around this file
mkdir -p "data-$id/worlds/$name"
jq -c '[{pack_id: .header.uuid, version: .header.version}]' "$dst/manifest.json" >"data-$id/worlds/$name/world_behavior_packs.json"

echo "created $dst (prefix $p) from the template, data-$id/ with the pack attached, service '$id' in docker-compose.yml"
echo "The pack plays a small SAMPLE world. Next (docs/worldbuilding/README.md, order of work):"
echo "  1. replace the sample in the content files only: scripts/map.js, structures.js, story.js, mechanics.js"
echo "  2. node tools/worldkit/lint.mjs $dst      # fails until no sample text is left"
echo "  3. node tools/worldkit/geocheck.mjs $dst"
echo "  4. tools/worldkit/testserver.sh start $id --fresh    # foreground, waits up to 15 min"
echo "  debug commands: PREFIX=$p MC=mc-$id-test tools/worldkit/dbg.sh step"
