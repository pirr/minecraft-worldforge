# 01 — Setup: what new-world.sh makes, going live, everyday commands

**Read this when:** you create a new world, or you need to know where its parts live.
**At the end:** `lint.mjs` shows only the "sample is still there" failures, and the sample world
starts on the test server.

## Create the world

```bash
tools/worldkit/new-world.sh <id> "<Name>" <prefix>
tools/worldkit/new-world.sh frost "Frostvale" frv
```

| Thing | Value |
|---|---|
| world id (lowercase, one word) | `<id>`: service name in docker-compose.yml, `./world.sh <id>` |
| world name | `<Name>`: LAN list, level name, log tag `[<Name>]` |
| pack folder | `addon/<id>_bp` |
| data folder | `data-<id>` (created by the server; the pack is attached in it already) |
| container | `mc-<id>`, test copy `mc-<id>-test` |
| prefix (2–4 letters) | `<p>`: tags (`<p>_mob`, `<p>_npc_<npc>`, `<p>_tmp`), dynamic properties (`<p>:state`), script events (`<p>:dbg`, `<p>:npc`) |

`new-world.sh` does all of this:
1. copies `tools/worldkit/template` to `addon/<id>_bp` with your prefix and name, and new UUIDs
   in `manifest.json` (never copy UUIDs from another pack);
2. adds a service `<id>` to `docker-compose.yml` (same ports as every world, so one runs at a
   time; profile `<id>`, so a plain `docker compose up` does not start it);
3. writes `data-<id>/worlds/<Name>/world_behavior_packs.json`, which attaches the pack to the
   world before it exists (BDS builds the world around it).

```
addon/<id>_bp/
  manifest.json                 # name, UUIDs, @minecraft/server 2.8.0, server-ui 2.0.0
  dialogue/<id>.json            # one NPC scene for all NPCs (the engine opens its own forms)
  scripts/map.js structures.js story.js mechanics.js        # CONTENT: yours
  scripts/main.js util.js noise.js styles.js geo.js build.js gen.js
          campaign.js combat.js menus.js debug.js hooks.js  # ENGINE: never edit
```

## Check it

```bash
node tools/worldkit/lint.mjs addon/<id>_bp       # only "the template's sample is still there" may fail now
node tools/worldkit/geocheck.mjs addon/<id>_bp
```

## Going live (only when the user agrees)

1. All tests in 09 pass.
2. `./world.sh <id>` stops the other worlds and starts yours. The first start builds the map
   (a few minutes).
3. Check `docker logs mc-<id>`:
   - `Pack Stack - [00] <Name> ... @ behavior_packs/<id>_bp`
   - `[Scripting] [<Name>] starting`, ... `world generation finished`, `ready`
4. Add the world to the repo root `README.md`: what it is, how to start it, its debug commands.

Never touch another world's pack, data or container (Expedition is played by children).

## Everyday commands

```bash
tools/worldkit/mc.sh -c mc-<id> <command>                    # any console command, prints the answer
PREFIX=<p> tools/worldkit/dbg.sh -c mc-<id> step             # pack debug commands (09)
tools/worldkit/mc.sh -c mc-<id> reload                       # load changed scripts, nobody is kicked
docker logs --since 2m mc-<id> 2>&1 | grep '<Name>\]'        # your pack's log lines
```

Consoles join through Play → Friends → LAN Games. If a console shows `Boat / InitialConnection-145`,
check that `ONLINE_MODE` is `"false"` (it is, in the service new-world.sh writes).
