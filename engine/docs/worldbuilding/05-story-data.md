# 05 — Story data: story.js

**Read this when:** you write the content of a designed scenario (02) into code.
**At the end:** lint passes (it checks every link below), and a playthrough script reaches the
victory (09).

## Exports

| Export | What it is |
|---|---|
| `WORLD` | `{ title, intro: [lines], victory: { title, sub, text }, help? }`: sidebar title, chat on first join, the end |
| `JOURNAL` | the journal item (opens the journal menu): `{ id: "compass", name, lore }` |
| `KIT` | starting gear: `{ armor: [["Head", "leather_helmet"], ...], items: [spec, ...] }` |
| `REWARDS` | `{ key: { armor: [[slot, id]], items: [spec] } }`; a step's `reward: "key"` gives it to everyone; `win` is given at the victory |
| `NPCS` | `{ id: { name, pos, yaw, type } }`; `pos: site("<site>", dx, dz)`; yaw 0 = facing south (+z); `type`: who the character is - the plan's `mob` (below) |
| `CAMPS` | one per land, in land order: `{ land, name, pos: site("<camp site>", 0, 4), r: 9 }` |
| `FIGHTS` | fights by id (07) |
| `CHAPTERS` | `[{ land, title, twist, steps: [step, ...] }]`, one chapter per land, in order; `twist`: what changes in the middle of the region and which step does it (lint requires it) |
| `SIDE` | side quests |
| `TALK` | dialogue |

Item spec: `{ id: "bow", n: 1, name: "§fЛук", lore: ["..."], ench: [["power", 2]], keep: true, lock: true }`.
`keep`: not dropped on death; `lock`: can't be moved out of the inventory. Quest items need both.
Check ids: `lookup.mjs items <text>`, `lookup.mjs enchant <text>`.

## Steps

| type | Fields | Completes when | Locator mark points to |
|---|---|---|---|
| `talk` | `npc` (+ `choices`) | the player presses the NPC's button (a right choice) | the NPC |
| `reach` | `camp` (index) | a player is inside that camp | the camp |
| `fight` | `fight` (FIGHTS id, trigger `"step"`) | the fight is won | nearest enemy / arena entry |
| `flag` | `flag`, `mechanic`, `at: [x, z]` | a mechanic calls `setFlag(flag)` (03), also if set earlier | `at` |

Every step has `short` (≤ 8 words: sidebar and action bar) and `text` (one or two sentences:
**what** to do and **where**, with a direction and a landmark). Directions: **north = -z, south =
+z, east = +x** (players walk east); lint warns when a text says north and the target is south. Optional on any step:
`reward: "key"`, `gate: i` (opens gate i: land i+1 becomes reachable), `barrier: "id"` (opens that
barrier when the step is done), `after: "message to everyone when it is done"`.

**Choices** (riddle, decision, M6, M18): a talk step with
`choices: [{ button, wrong?, flag?, after? }, ...]` shows one button per choice. A choice with
`wrong: "text"` shows the text and the step stays (a riddle's wrong answers: give a hint, no
penalty). A right choice finishes the step; its `flag` is set (later steps, barriers and
mechanics can depend on it: `hasFlag("spared_thief")`); its `after` is told to everyone. The
TALK text of that step is the question.

**Anything else is a `flag` step** with a mechanic in mechanics.js (03). Its `mechanic` names it:
`"M2"` from the catalog or `"custom: <what players do>"`; lint requires it and warns when the same
mechanic comes back in the next chapter.

Rules lint enforces: every NPC, camp, fight, reward, barrier and gate a step names exists; every
gate is opened by some step; **no step targets a land whose gate is still closed** at that step;
every `flag` step's flag is set by `setFlag("...")` in mechanics.js or by a choice.

```js
export const CHAPTERS = [
  {
    land: 0,
    title: "Глава 1: Солёный берег",
    twist: "the third lamp wakes the drowned: they climb onto the pier (the fight crabs, step 0.2)",
    steps: [
      { type: "talk", npc: "keeper", short: "Поговори со Смотрителем", text: "Смотритель маяка ждёт у костра в лагере." },
      { type: "flag", flag: "lamps", mechanic: "custom: light three lamps (buttons)", at: [90, 22], short: "Зажгите три фонаря на пирсе", text: "Пирс к югу от дороги: на каждом фонаре кнопка." },
      { type: "fight", fight: "crabs", short: "Отбейте пирс", text: "Из воды лезут утопленники! Отбейте пирс.", reward: "ch1", gate: 0 },
    ],
  },
];
```

## Side quests (SIDE)

`{ id, land, giver, type, title, text, reward: [spec], after? }` plus by type:

| type | Fields | Done when |
|---|---|---|
| `collect` | `set`, `n`, `item` (what one find is called), `found?: [text per find]` | `n` MARKERS of that set picked up (walk up to them) |
| `kill` | `mobs: ["zombie", ...]`, `n` | `n` of those killed in that land (only monsters from FIGHTS exist) |
| `fight` | `fight` (FIGHTS id, trigger `"side"`: starts when the quest is taken and someone comes near) | the fight is won |
| `flag` | `flag`, `at?: [x, z]` | a mechanic calls `setFlag(flag)` |

The giver's form shows `[!] Просьба: <title>`; taking it adds it to the sidebar and the blue
locator mark. Rewards go to everyone. Use 1–2 per region, each from a different family than the
region's main step (02).

## Dialogue (TALK)

```js
export const TALK = {
  keeper: {
    "0.0": { text: "Маяк погас...\n\nСначала зажгите три фонаря на пирсе, к югу от дороги.", button: "Зажжём!" },
    "0.*": { text: "Пирс к югу от дороги. Кнопки на фонарях." },   // the rest of chapter 0
    "*": { text: "Удачи в пути!" },                                // any other time
    done: { text: "Маяк снова светит. Спасибо!" },                 // after the victory
  },
};
```
Key `"<chapter>.<step>"` is used while that step is active (for a talk step: its own question
and `button`); then `"<chapter>.*"`, then `"*"`.

- At most 4 short paragraphs per screen; children skip long text.
- Every quest-giving text ends with **what to do and where** ("…на восток по дороге, у мельницы").
- Colours: `§6` gold for names and important things, `§e` yellow goals, `§7` grey hints, `§c` red
  danger, `§a` green success, `§5` purple magic, `§r` reset.

## What the engine does with it (no need to read campaign.js)

- The state (chapter, step, unlocked lands, flags, choices, side quests, fights, collected
  markers) is saved in the world and survives restarts.
- Finishing a step: `after` message, reward to everyone, gate opens (title "Путь открыт!"),
  the next step's text in chat with a sound. The last step of the last chapter → **victory**
  (titles, `REWARDS.win`, fireworks, time played).
- Every second: Adventure mode, gear mending, borders (no entering locked lands), camps (respawn,
  regeneration, weapons handed back), markers, locator marks, action bar, sidebar, reach and flag
  checks, barriers, NPCs kept in place.
- A player who joins late gets the kit and every reward so far and is sent to the furthest camp.
- **Reset** (journal → "Начать заново", or `dbg reset`): every barrier, marker and fixture back to
  its start, fights and monsters removed, state cleared, everyone back to the first camp.

## Characters look like who they are (NPCS `type`)

Up to 2026-12-08 every character was the same `minecraft:npc` person: in Bremen the donkey, the dog, the cat and the
rooster were four identical people. Give each character the mob the story makes it (`type`, from the plan's `mob`):
a cat `cat`, a dog `wolf`, a rooster `chicken`, a donkey `donkey`, a fox `fox`, an old owl `parrot`, a peasant or a
smith `villager_v2`, a giant or a guard of stone `iron_golem`, a snowman `snow_golem`, a frog-princess `frog`.
`npc` (a person) only when no mob fits.

Allowed: npc, villager_v2, cat, ocelot, fox, wolf, parrot, chicken, cow, mooshroom, pig, sheep, rabbit, donkey, horse,
goat, llama, panda, polar_bear, frog, turtle, axolotl, allay, iron_golem, snow_golem, armadillo, camel, sniffer - each
was hit by a simulated player and stood still, took no damage and did not hit back (nativetest `npcmob_*`). Not: bee
and wandering_trader (they hurt the player), hostile mobs. The engine keeps a mob character in place and unhurt;
players talk to it by **hitting** it (a mob has no dialogue button) - say so in the step text the first time
("ударь Кота, чтобы поговорить"). lint checks the type; plancheck checks it is the plan's `mob`.

