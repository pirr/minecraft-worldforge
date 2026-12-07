#!/usr/bin/env bash
# Brings a template world's engine up to date: rewrites its engine files from tools/worldkit/template
# (with the world's prefix and name). The four content files (map.js, structures.js, story.js,
# mechanics.js) are not touched. Also undoes accidental edits of engine files.
#
#   tools/worldkit/upgrade.sh <id>
#
# Afterwards: lint, then on a running server `mc.sh -c mc-<id> reload` (or restart when a new
# engine file was added: reload cannot see new files).
set -euo pipefail
cd "$(dirname "$0")/../.."
[ $# -eq 1 ] || { sed -n "2,10p" "$0"; exit 1; }
[ -d "addon/$1_bp" ] || { echo "no addon/$1_bp"; exit 1; }
node tools/worldkit/template.mjs --upgrade "addon/$1_bp"
node tools/worldkit/lint.mjs "addon/$1_bp" | tail -1
