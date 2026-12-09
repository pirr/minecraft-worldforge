# 10 — Gotchas: symptom → cause → fix

Every row here happened in this repository.

## World and blocks

| Symptom | Cause | Fix |
|---|---|---|
| An NPC, the camp or a lever stands in water nobody built there | BDS water flows from any water block into the air beside it (up to 7 blocks over a floor) and down any hole: a river at its bank's level, a clearing that cuts the bank, a water column without walls (2026-12-09 morozko: the camp's clearing cut the brook's bank) | lint spreads the water and fails where it reaches them: close that side with a solid block, keep clearings off the bank, lower the water, or move the NPC |
| A door "didn't open" after a quest | a mechanic changed blocks itself, in a chunk that did not tick (no player within ~64 blocks) | make it a `BARRIER` with `openFlag` (06): the engine applies it when the chunk ticks |
| Players fall into a pit behind an opened door, or a closed door has a gap below | the barrier box was placed at the height of a nearby point, but the ground slopes | box from `ground(x, z)` at **its own** x and z up to the top of the doorway |
| "I can't get up the mountain" | a 2-block step where a road meets a site, or a stair shorter than its climb | geocheck; longer `STAIRS`, or a site `base` closer to the land |
| Players climb straight at cliffs | the locator mark points straight at a goal up a stair | put the flag step's `at` at the stair foot, or split the step (08) |
| A path block turned into dirt | a block (fence, gate) was placed on top of a dirt path | expected; harmless |
| `fill` says "0 blocks filled" | the blocks were already that type | not an error |
| fill/setblock fails with "outside of the world" | the chunk is not loaded or not ticking | `tickingarea add ...` first, then remove it |
| A generation slice fails or freezes | `isChunkLoaded` returned true before the chunk ticked | `loadArea` waits 10 more ticks; use it |
| `fillBlocks` throws for big boxes | more than 32768 blocks, or y below -64 | `util.fill()` splits and clamps |
| `tickingarea remove X` then `add X` does nothing | the remove applies later in the same tick | use different names, or wait a tick |
| Trees missing in a new version | tree feature names changed | the engine tries a list once; plain trees are used instead |
| Quest buttons (targets, plates) are missing, the step can't be done | placed by a structure far from its listed x (outside the loaded slice) | put them in `FIXTURES`; lint's dry run and `selftest` find them |
| Players can't get out of a river or off a boat | a bank or dock 2+ blocks above the water surface | use `RIVERS` (banks slope by themselves); a dock at the water surface + 1; `WALK_CHECKS` with `swim: true` (04) |
| `"dirt_path" is not a block` and similar | a guessed id | lint suggests the right one; `lookup.mjs blocks <text>` |

## Monsters and fights

| Symptom | Cause | Fix |
|---|---|---|
| Monsters spawn but don't come; players hunt them everywhere | they spawned 30–45 blocks away; vanilla mobs notice players at ~16 blocks (zombies 35) and need sight | spawn 10–28 blocks from players; teleport stragglers (07) |
| Provoked monsters run *away* | `applyDamage` with a damager knocks them back | don't provoke; teleport closer |
| The fight starts again at wave 1 | players walked away and the fight was reset | pause and resume the same wave |
| "spawn ... failed: LocationInUnloadedChunkError" | a spawn point far from all players | spawn near players, try the next point |
| Old monsters show up later | their chunk unloaded and the fight forgot them | the stray sweeper removes untracked `<p>_mob` monsters |
| A tracked mob counts as dead but isn't | `isValid` is false in unloaded chunks | treat invalid as gone; the sweeper cleans up |
| Undead burn at dawn mid-fight | sunlight | fire resistance on spawn (done in `spawnMob`) |

## Players

| Symptom | Cause | Fix |
|---|---|---|
| "My weapon broke and I can't craft" | Adventure mode: no mining, no crafting | auto-mend at 60 % wear, restock at camps (08) |
| A bow draw gets cancelled | the held item was replaced by script | mend only past the 60 % threshold, every 5 s |
| `querytarget` y looks 1.6 too high | it reports eye level | feet = y − 1.62 |
| A form never shows | the player was busy (chat open, another form) | `showForm()` retries on `UserBusy` |

## Server, network, tools

| Symptom | Cause | Fix |
|---|---|---|
| Console says "Boat / InitialConnection-145" | Mojang bug BDS-23108 with online mode | `ONLINE_MODE: "false"` |
| Console says "Blaze / InitialConnection-44" | server id conflict: likely two servers visible on the LAN with the same id (for example a test copy of the same world) | stop test servers (`testserver.sh status`, then `clean`), then restart the world |
| The container is always "unhealthy" | the image's RakNet ping doesn't work with NetherNet | disable the healthcheck (harmless) |
| Two worlds can't run together | both need UDP 7551 for LAN discovery and the same ports | one at a time: `./world.sh <id>` |
| The bot can't join the test server | LAN visibility off: BDS then opens no HTTP port | `testserver.sh` keeps it on |
| The bot gets "connection refused" although the log says `ready` | a server re-created right after the old one sometimes never opens its join port | `testserver.sh start` checks the port and restarts once by itself; or `docker restart mc-<id>-test` |
| The bot stands on a pressure plate, nothing happens | the headless bot has no physics, so it never presses plates | test plate events with `dbg press`; position checks work with `tp` |
| The pack doesn't load | the world's `world_behavior_packs.json` doesn't list the pack UUID | new-world.sh writes it; lint checks it |
| Script changes don't apply | scripts are loaded at start | `mc.sh reload` (players stay connected) |
| "Tested" world, but players get stuck | the test teleported the bot past the obstacle, or set the flag with `dbg flag` | proof of play (09): real triggers only; geocheck coverage for every crossing |
| A mechanic's counter flickers or never shows | it wrote the action bar, which the HUD rewrites every second | `setFlagProgress(flag, "2/4")` (03) |
| lint: `engine files differ from tools/worldkit/template` | an engine file was edited, or the template got newer | `tools/worldkit/upgrade.sh <id>` rewrites the engine from the template (content stays); put your code in mechanics.js |
| lint: `needs twist` / `estimated playing time ... under 40 minutes` | the design is thin | a twist per chapter; more steps with mechanics, side quests, waves (02 §2, §6) |
| lint: `players can walk around it` | a gate or door stands in an open field | put it in a ring gap, in the gap of `crossWall` (with `crossGate`: a wall across the whole land), between walls, in a gorge or on a bridge (06) |
| lint: `needs mechanic` | a flag step without `mechanic: "M<n>"` or `"custom: ..."` | name the mechanic (05) |
| A timed step works in the test but not for one real player | the test teleported between the places | `play.sh walk`; a window ≥ 1.5 × walking time or a solo branch (03) |
| `lookup.mjs api` does not show a method like `getState` | (fixed) generic methods were skipped | `lookup.mjs api BlockPermutation.withState` |
| lint: `the template's sample is still there` | sample texts are left in a content file | replace them; the sample's mechanics too, if your story doesn't use them |
| lint: `... is in land N, but only lands 0..M are open at this step` | a step points into a land whose gate opens later | add `gate: M` to the last step of land M's chapter, or move the target |
| After `reload`: `Import [x.js] not found`, and the whole pack stops | `reload` only sees files that existed at server start | add new files only when you can restart: `docker restart mc-<id>`, then check for `ready` |
| Your shell dies while stopping something | `pkill -f pattern` matched your own command line | PID files (`bot.sh stop`), or `docker rm -f` |
| A script error appears nowhere | the content log is off | `CONTENT_LOG_CONSOLE_OUTPUT_ENABLED: "true"`; errors show in `docker logs` |
| A Mojang JSON file won't parse | it has `//` comments | strip comments first (see `tools/worldkit/mobstats.mjs`) |
| lint: `players can't walk up to <npc> ... when the step starts` / play.sh: `FAIL talk ... not within 5 blocks` | the NPC who gives a step stands inside a closed building or behind the barrier that step opens (a riddle keeper inside the house the answer unlocks) - players can never ask; the bot used to talk from anywhere | put the NPC where players stand before the step: at the door, on the porch; in the playthrough `stand` next to it before `talk` |
| lint: `inside the arena's walls players can stand N blocks from its centre ..., but arena.r is R` | `FIGHTS.<id>.center` / `arena.r` do not match the ring's walls: during the fight everyone farther than r is teleported back to the entry, again and again | center = the x, z you gave `ring()`, r = its radius |
| lint: `when flag "<f>" opens its barriers, N built blocks hang in the air` | a collapse (twist) removed the walls but left the roof or upper floor, or put "rubble" above the ground | remove the roof and what hangs with the same flag (barriers with `openBlock: AIR`); rubble at `y = siteY` on the ground |
| lint: `the right answer ... is formatted differently from the wrong ones` | the right button is green (`§a`), the wrong ones plain or red: the colour gives the riddle away | same format for every answer button; colour only the reply (`after` / `wrong`) |
| lint: `players use <fixture> ... but its text never says "кнопку"` | the step names a button or lever only by a pretty name ("press the stake") and players don't see what to press | say what and where: "нажми каменную кнопку на земле у колышка", "дёрни рычаг у восточной стены" |
