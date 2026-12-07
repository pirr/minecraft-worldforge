#!/usr/bin/env bash
# Downloads the reference material for writing world add-ons into docs/worldbuilding/reference/:
#   api/      Script API type definitions (@minecraft/server, @minecraft/server-ui) from npm
#   vanilla/  block states, items, entities, effects, enchantments, commands (Mojang/bedrock-samples)
#   vanilla/entities/  vanilla behavior files of the mobs used in fights
#   mobs.md   summary table generated from those behavior files
# Run it again after a Minecraft update (change the versions below first).
#
#   tools/worldkit/fetch-reference.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

SERVER_API=2.8.0          # must match "dependencies" in the pack manifest.json
SERVER_UI_API=2.0.0
SAMPLES_TAG=v1.26.60.5    # https://github.com/Mojang/bedrock-samples/releases
MOBS="zombie husk drowned zombie_villager_v2 skeleton stray bogged wither_skeleton spider cave_spider witch blaze ravager vindicator pillager evocation_illager creeper slime phantom breeze skeleton_horse zombie_horse wolf iron_golem villager_v2 npc"

OUT=docs/worldbuilding/reference
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT/api" "$OUT/vanilla/entities"

echo "== Script API types (npm)"
(cd "$TMP" && npm pack "@minecraft/server@$SERVER_API" "@minecraft/server-ui@$SERVER_UI_API" --silent >/dev/null)
for pkg in "server-$SERVER_API" "server-ui-$SERVER_UI_API"; do
  mkdir -p "$TMP/$pkg"
  tar -xzf "$TMP/minecraft-$pkg.tgz" -C "$TMP/$pkg"
  cp "$TMP/$pkg/package/index.d.ts" "$OUT/api/$pkg.d.ts"
  echo "   $OUT/api/$pkg.d.ts"
done

echo "== Vanilla data ($SAMPLES_TAG)"
RAW="https://raw.githubusercontent.com/Mojang/bedrock-samples/$SAMPLES_TAG"
for f in blocks items entities effects enchantments; do
  curl -fsSL "$RAW/metadata/vanilladata_modules/mojang-$f.json" -o "$OUT/vanilla/mojang-$f.json"
  echo "   $OUT/vanilla/mojang-$f.json"
done
curl -fsSL "$RAW/metadata/command_modules/mojang-commands.json" -o "$OUT/vanilla/mojang-commands.json"
echo "   $OUT/vanilla/mojang-commands.json"

echo "== Mob behavior files"
for m in $MOBS; do
  if curl -fsSL "$RAW/behavior_pack/entities/$m.json" -o "$OUT/vanilla/entities/$m.json" 2>/dev/null; then
    printf '   %s' "$m"
  else
    rm -f "$OUT/vanilla/entities/$m.json"
    printf '   (no %s)' "$m"
  fi
done
echo

node tools/worldkit/mobstats.mjs "$OUT/vanilla/entities" > "$OUT/mobs.md"
echo "   $OUT/mobs.md"

cat > "$OUT/SOURCES.md" <<EOF
# Reference material — sources

Downloaded by \`tools/worldkit/fetch-reference.sh\` on $(date -u +%Y-%m-%d).

| Folder | Source | Version |
|---|---|---|
| \`api/\` | npm \`@minecraft/server\`, \`@minecraft/server-ui\` (type definitions) | $SERVER_API, $SERVER_UI_API |
| \`vanilla/*.json\` | github.com/Mojang/bedrock-samples \`metadata/\` | $SAMPLES_TAG |
| \`vanilla/entities/\` | github.com/Mojang/bedrock-samples \`behavior_pack/entities/\` | $SAMPLES_TAG |
| \`mobs.md\` | generated from \`vanilla/entities/\` by \`tools/worldkit/mobstats.mjs\` | — |

Do not read these files whole (they are large). Look things up with:

    node tools/worldkit/lookup.mjs help
EOF
echo "done"
