# nativetest — vanilla mechanics tried by a simulated player in Adventure mode

Before a vanilla block or item goes into a mechanic (03-mechanics.md), check here that an
**Adventure** player can really use it: worldforge worlds run in Adventure, where most block
interactions are refused. A simulated player (`@minecraft/server-gametest`, Beta APIs) does what a
player does: walks, sneaks, uses an item on a block, rides, jumps.

```bash
tools/worldkit/nativetest/nativetest.sh start              # own container mc-nativetest, port 19642
tools/worldkit/nativetest/nativetest.sh run all            # or: run vault sculk  /  run brush@creative
tools/worldkit/nativetest/nativetest.sh reload             # after editing nativetest_bp/scripts/main.js
tools/worldkit/nativetest/nativetest.sh stop
```
`<test>@creative` runs a test as a Creative player: a control that tells "Adventure refuses it"
from "the simulation can't do it".

## Results (BDS 1.26.63, 2026-12-08)

| Test | Adventure player | Readable signal for a mechanic |
|---|---|---|
| vault + trial_key | **works**: key taken, `vault_state` unlocking > ejecting > inactive, loot thrown out | `vault_state` = ejecting |
| sculk_sensor | **works**: walking sets it off (phase 0>1>2), **sneaking does not**; a teleport's landing does; wool around it blocks everything | `sculk_sensor_phase` = 1 |
| wind_charge | **works**: thrown at the feet, the player rises ~4.7 blocks | player y |
| slime floor | **works**: a fall of 8 bounces back up 5.5, no damage | - |
| bubble column (soul sand under water) | **works**: lifts the player 9 blocks to the top | player y |
| powder_snow | **works**: sinks 2 blocks without boots; **with leather boots walks over** | player y |
| ender_pearl | **works**: thrown, the player lands where it hits | player position |
| minecart on powered rails | **works**: interact = get in, rides along | riding component |
| bell | **works**: interact rings it | `toggle_bit` |
| chiseled_bookshelf | **works**: a book goes in | `books_stored` (bit per slot) |
| copper_bulb + button | **works**: each press toggles, it stays lit without power | `lit` |
| decorated_pot | **not by hand** (Adventure); **an arrow breaks it** and it drops sherds/bricks. Worlds turn `projectilesCanBreakBlocks` off: there the engine breaks a FIXTURES pot an arrow hits | block becomes air |
| brush on suspicious_sand | **refused** in Adventure, even with `can_destroy`; Creative brushes | - (script it) |
| lodestone + compass | no change, also in Creative: simulation limit, unknown | - |
| scaffolding climb | no climb, also in Creative: simulation limit, unknown | - |
| item frame | item goes in; the turn is not seen (no comparator signal, no script event) | unknown |
| tripwire | not seen tripping (state read may be wrong) | unknown |
| mobs as story characters (`npcmob_<type>`, 2026-12-08) | 30 types with resistance/weakness/slowness 255, hit 3x: no damage, none hit back except bee (stings) and wandering_trader (its llamas spit); a hit reaches `entityHitEntity`; knockback ~7 blocks (npc and iron_golem 0) | yes: NPCS `type` (05), engine puts it back |
| simulated `interactWithEntity` | does not fire `beforeEvents.playerInteractWithEntity` for any of them, also `npc` (simulation limit, unknown) | talk by hitting |
| a world's characters (`worldnpc`, NT_PACK) | bremen copy with donkey, wolf, cat, chicken: all four spawned as their mob, hit one - stayed (0.1 block), unhurt, player unhurt | yes |

## The engine on a built world

`NT_PACK=<a world's _bp> nativetest.sh start` loads a built world's pack too; `run engine` sets off its
watched FIXTURES near (20, 8), (23, 8), (20, -8), (23, -8) (add them to the copy's structures.js with
handlers that print `NTH <id>`). 2026-12-08 on bremen: vault, pot (arrow) and bell called their handlers
once; selftest 60/60 after a reset; `dbg press` runs a watched block's handler.
