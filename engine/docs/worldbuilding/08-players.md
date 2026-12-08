# 08 — Players: guidance, HUD, gear, camps, late joiners

**Read this when:** you work on what players see and carry, or how they join. All of this is
built into the engine; this file says what it does and what your content must give it.

## Guidance: players must always know where to go

Three layers, all updated every second:
1. **Sidebar**: `WORLD.title`, the chapter title, `» <step short>` with progress, up to 3 side
   quests, minutes played.
2. **Action bar**: `» <step short> <counter> (<distance> бл.)`, or the boss health bar during a
   boss fight. It is rewritten every second, so **a mechanic never
   writes the action bar itself**: it sets its counter with `setFlagProgress(flag, "2/4")`, which
   shows on the sidebar and the action bar. One-time events use a title or chat.
3. **Locator bar waypoints** (`LocationWaypoint`, `gamerule locatorbar true`): **yellow** for the
   main goal, **blue** for the nearest side quest. Friends show up too.

**The mark must lead along a walkable way.** It points straight at the goal: the NPC, the camp,
the nearest enemy or arena entry, a flag step's `at`. If the goal is up a stair or behind a
ridge, put `at` at the foot of the way up (or split the step in two), so players are never led
into a cliff.

Also: NPC texts always say direction and landmark, and the journal (the compass item) shows the
goal with distance and direction, the party, the map of lands, "back to camp" and "restart".

## The solo variant is still a challenge

"Solo" makes a two-player step doable by one, not trivial. Keep every action of the step: one player presses the
lever, then crosses; stands on the plate, then shoots within the time window. Never let reaching the end of the
place complete the step by itself (2026-12-08 bremen bridge: solo counted all three checkpoints when the player
landed on the third log - the levers did nothing, the crossing took two jumps). Ease it with time and distance
(a longer window, the target closer), not by skipping actions.

A target the shooter must hit is **seen** from where he stands (the plate of the step, or the step's place):
not behind a wall, not level with a wall's top behind it (2026-12-08 bremen: the target stood 9 blocks behind two
walls at their height - invisible from the plate, the player never found it). The selftest checks the line of sight
from the target's plate (or the step's `at`) to the target.

## The world tells it without words

Players skip text: children don't read a long line, nobody reads it twice. The sidebar and the marks
say *where*; **the blocks must say *what* and *why***. A player who has not read a single line should
still see where to go, what to use and that it worked.

1. **A landmark for every goal, seen from the way there.** Something tall and lit at each step's
   place: a lantern post, a campfire (its smoke shows from far away), a beacon beam, a tower, a big
   tree. A player on the road sees it before the locator mark matters.
2. **Light leads, dark warns.** Lanterns or torches along the way to the goal; a dark entrance with
   bones, cobwebs or sculk says "danger, take care". Don't light dead ends.
3. **One colour language per world.** Gold blocks / gold carpet = a reward or the goal; red
   (redstone block, red wool) = a switch or danger; cracked stone bricks = can be broken (M9);
   a target block = shoot here (M8); a vault = a key opens it (M31); sculk = be quiet (M32);
   decorated pots = smash them (M33). Use the same block for the same meaning everywhere.
4. **Show the key next to the lock.** What opens a thing is shown at it: an item frame with the key
   item beside the vault, an armor stand holding a bow by the targets, the pattern of a code drawn
   in wool next to the shelves (M34), a sign-free picture rather than a sentence.
5. **Every action answers in blocks.** A press lights a lamp (M35), opens a door, sends particles
   and a sound; a fail has its own sound (a bass note, a villager "no"). Progress is visible in the
   world - three of four lamps lit - not only as "3/4" on the sidebar.
6. **Teach, then test.** The first time a mechanic appears it is safe and obvious (one pot, one
   sensor, a short gap); the next time it is harder. Never the hard version first.
7. **Words are the last layer.** An NPC line names the landmark and the action in a few words
   ("Иди к маяку, разбей горшки стрелами"); everything else the world already shows.

## Adventure mode: players cannot craft, mine or repair

- **Mend gear automatically:** every 5 s, any item worn past 60 % gets its durability reset
  (`mendGear`). Not more often: replacing the held item cancels a bow being drawn.
- **Give back lost weapons:** at a camp, a player without a weapon gets the best one earned so far
  (the last weapon in `KIT` and the rewards), and the `KIT` bow if they lost it.
- **Infinity bow plus 1 arrow** in the kit, so archery never runs out.
- **Food:** bread in the kit, cooked food in rewards. Hunger is not part of the fun.
- `keepInventory` is on. Quest items have `keep` and `lock`.
- To let players break or place specific blocks, use role tools (M9): `setCanDestroy` and
  `setCanPlaceOn`.

## Camps

`CAMPS` (story.js): one per land, built with `camp(siteId)` (04). Inside the camp radius: the
respawn point is set (once per camp, with a title), regeneration, weapons handed back. Put the
land's first NPC there, so the land's story starts at its camp.

## Joining, late joiners, split screen

- A player new to this run (or after a reset) gets a clean inventory, the kit and every reward
  given so far, is sent to the furthest unlocked camp and sees `WORLD.intro`. Everyone always has
  the journal.
- Split screen: two players on one console are two normal players. Forms open per player. Keep
  titles short (they cover half a screen). Never require reading long text.
- If a player leaves, nothing may stay locked to them: a mechanic that gives one player a role
  or an item must hand it to someone online (03, M13).

## Feedback checklist (every time something happens)

| Event | Feedback |
|---|---|
| new step | chat line `§e[Задание]§f <text>` + `random.orb` sound |
| progress (1/4) | `setFlagProgress(flag, "1/4")` (sidebar + action bar) + `random.pop` or `random.orb` |
| step done / gate open | title + subtitle + `random.levelup` or `random.door_open` |
| reward | chat `§6[Награда]` + the items |
| danger | title in `§c` + `raid.horn` or a mob sound |
| side quest offered | the NPC's button shows `§9[!] Просьба: ...` |
| world changes | particles (`minecraft:huge_explosion_emitter`, `villager_happy`) where it happens |

Sound ids: `random.orb`, `random.levelup`, `random.pop`, `random.door_open`, `random.totem`,
`raid.horn`, `mob.wither.spawn`, `note.harp` (with a pitch), `fire.ignite`, `ambient.weather.thunder`.
