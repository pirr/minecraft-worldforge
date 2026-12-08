# 02 — Story design: from a story to a good Minecraft quest

**Read this when:** you invent a new world or judge a scenario before any code is written.
**At the end:** a filled-in scenario sheet (template at the bottom) that scores well on the checklist.

Keep it simple. A world is fun because players **do** varied things together, not because the
code is clever. Every mechanic in this guide is cheap to build (see 03-mechanics.md). Pick from it
instead of inventing new systems.

## 1. Where stories come from

Use stories that are free to use, or use only the *shape* of a story:

| Source (free to use) | Good for | Example set pieces |
|---|---|---|
| Russian fairy tales and bylinas | quests, riddles, magic objects | Koschei's death hidden in a needle inside an egg inside a duck (a nested chain of finds); Baba Yaga's hut that turns to face you; the Firebird's feather; Sadko's underwater kingdom |
| Greek myths | journeys, monsters, trials | Theseus' labyrinth with a thread; the clashing rocks (a timing crossing); the Golden Fleece and its dragon |
| Norse and Finnish myths (Kalevala) | cold, forging, giants | forging the Sampo; a bridge of ice; wolves that chase the sun |
| Verne, Stevenson, Defoe, Swift | expeditions, islands, treasure | descent into a crater; a raft on an underground sea; a treasure map in pieces; shipwreck survival |
| Real history and nature | believable stakes | a polar expedition (cold, shelters), Pompeii (an eruption countdown), a lighthouse in a storm, a gold rush |
| Genre shapes | structure for any theme | heist, siege, escape, rescue, race, mystery, tournament, caravan, haunted house, time loop |

Modern films, books and games are copyrighted. Take only their **shape** (a heist in three phases,
two heroes who must cooperate). Never take their names, characters, places or look.

### How to turn a story into a world (story mining)

1. Pick a source. Write down its **5–8 most memorable moments** (set pieces).
2. For each moment, ask: *what do the players DO with their hands here?* Pick a mechanic from
   03-mechanics.md. A moment that is only something to watch or read becomes a short title or a
   line of dialogue, not a quest step. **The source's most famous moment** (a song, a riddle, a
   catchphrase, the trick at the end) must become something players *do*, ideally in the finale.
3. Group the moments into 4–6 regions, about 10 minutes each. Each region gets one place, one
   main goal and one main mechanic.
4. Check variety (section 3) and co-op (section 4). Swap mechanics until both pass.
5. Fill in the scenario sheet (section 8) and score it with the checklist (section 6).

## 2. The shape of a one-hour world

- **4–6 regions** in a row, separated by gates. Each region has:
  - an arrival (a camp, an NPC who sets the goal);
  - a main objective of 2–4 steps;
  - 1–2 optional side quests nearby;
  - a payoff: a reward, the gate opening, and a visible change in the world.
- **Steps take 2–5 minutes each.** A region should take no more than 12 minutes.
- **Escalation:** each region is a little harder, bigger or stranger. The finale combines mechanics
  the players have already learned.
- **Rhythm:** alternate tension (fight, timer) with calm (explore, talk, collect). Never put two
  fights back to back without something calm between them.
- **A "wow" moment in every region:** a view, a collapse, a giant boss reveal, the land changing
  (snow melting, a river flowing again). These are cheap: titles, sounds, and `fill` with
  `openBarrierAnimated` (06).
- **Audience:** families and children on consoles. Use short texts, clear goals and no lost
  progress. Nothing gory. Make it a little scary at most, and only at night.

## 3. Variety: never repeat yourself

Every mechanic belongs to one **family**:

| Family | Players… | Examples (03-mechanics.md) |
|---|---|---|
| FIGHT | defeat enemies | waves with a goal, boss with phases, hold the zone |
| PUZZLE | think | lever pattern, riddle door, code from clues, sound sequence |
| EXPLORE | find | hidden collectibles, secret wall, map fragments, landmarks |
| MOVE | cross terrain | parkour with checkpoints, boat or horse ride, race against rising lava |
| COOP | act together | two plates at once, split paths, guide and walker, carry and protect |
| STORY | decide and feel | choice with a consequence, world transformation, pet, rescue |

Rules:
1. Two regions next to each other must not share their **main** family.
2. Each region introduces **one** new mechanic, or a twist on an old one: **teach, then test, then
   twist.** First a lever puzzle with 2 levers and a hint, later 4 levers with no hint, later
   levers that must be pulled by two players at once.
3. Across the world, use at least 5 of the 6 families. The finale uses 2–3 of them together, for
   example a boss fight (FIGHT) where players must also light pillars together (COOP) to make
   the boss vulnerable.

## 4. Co-op: design for 2–3 players

The players are usually 2 on one TV (split screen) plus 1 on a Switch. They sit in the same house
and can talk. Use that.

**Principles**
1. **Interdependence.** The best co-op steps need two players at the same time or in turn: two
   plates, two keys, one player guides and one walks, one player carries and the others protect.
2. **Nobody waits more than about 30 seconds.** If one player does the main action, give the
   others a job too (guard, look out, light the way).
3. **Roles beat copies.** Give different tools to different players: a pickaxe that can break
   cracked stone (`setCanDestroy`), planks that can be placed on supports (`setCanPlaceOn`), the
   lantern, the map. Let players pick a role in a form, and reassign it if someone leaves.
4. **Always a solo fallback.** If only one player is online, the step must still be possible:
   a longer time window, an NPC or a "stone weight" that holds the second plate, a lever instead
   of a plate. Never lock the story behind 2 players.
5. **Scale, don't multiply.** With more players: more enemies (×1.5 per extra player), a faster
   zone capture, shorter timers. The goal stays the same.
6. **Friendly competition in small doses.** A race or an archery contest between chapters is fun.
   Show the scores, but reward everybody.

**Co-op patterns that are cheap to build** (details in 03-mechanics.md):

| Pattern | What happens | Solo fallback |
|---|---|---|
| Two keys | two plates or levers far apart must be held at once | longer window, or a lever that stays down |
| Split paths | the team splits into two corridors; each side opens the other side's door | one player runs both sides (the doors stay open) |
| Guide and walker | one player looks at a pattern from above and talks the other through a dark maze or a floor of safe tiles | the pattern is also on a sign at the start |
| Carry and protect | the carrier of a heavy relic is slowed; the others fight off attackers | fewer attackers |
| Hold the zone | more players in the circle make the progress bar fill faster | slower, but possible alone |
| Distributed clues | each player's journal shows a different part of the code | a solo player gets all the parts |
| Builder and guard | one player places planks to bridge a gap while another shoots flying enemies | fewer enemies |

## 5. Making a weak scenario interesting (upgrade recipe)

Go through every step of the scenario and apply the first rule that fits:

1. **"Go to X"** → put something on the way: a gap to bridge, a gate that needs a mechanism, a
   guardian, or darkness that needs a light carrier.
2. **"Kill N monsters"** → give the fight a goal: protect something, hold an area, destroy the
   spawners (totems), survive until dawn, or a boss with phases. See 07-fights.md.
3. **"Bring item Y"** → make it hidden (needs a clue), guarded, or reachable only together (two
   keys).
4. **"Talk to Z"** → add a choice with a consequence (help the thief or turn them in), or make
   the NPC ask for proof (show the item).
5. **Add one twist per region.** Something changes in the middle and the plan must change: the
   bridge breaks (the way goes through a cave), the friendly NPC was the villain, the river floods
   the path, a door locks behind the party. The region's own fight with a new name is not a twist.
6. **Make the world respond.** After success, change the place for good: repair the village,
   bloom the meadow, unfreeze the waterfall, light the lighthouse. This is the cheapest strong
   reward.
7. **Give a tool that opens something.** A reward from region 2 (a pickaxe for cracked stone) can
   open a secret in region 3, and a shortcut or treasure back in region 1.

**Worked example.** Weak version: "Go to the mine. Kill 10 skeletons. Bring the crystal to the
smith." Upgraded version:
1. The mine entrance has collapsed. Only the player with the miner's pickaxe can break the cracked
   stone, and the others hold off bats (role tools, MOVE plus COOP).
2. Inside it is dark. One player carries the lantern (the only light), and the others must stay
   close to it (carry and protect).
3. The crystal sits in a cave with two pressure plates 20 blocks apart. The gate to it opens only
   while both are held (two keys).
4. When the crystal is taken, the cave starts to flood. The water rises every 3 seconds: run back
   along the path with checkpoints (race, the twist).
5. The smith forges a new tool from it, and the mine lights up for good (the world responds).

## 6. Quality checklist (score every quest step, 0–2 points each)

| # | Question | 2 points when… |
|---|---|---|
| 1 | **Verb** | players do something active, not just walk and talk |
| 2 | **Clarity** | the goal fits in 8 words on the sidebar; the locator mark leads there along a walkable way |
| 3 | **Novelty** | the mechanic is new in this world, or a clear twist on an earlier one |
| 4 | **Co-op** | every player present has something to do |
| 5 | **Feedback** | every bit of progress gives a sound, particles and a counter |
| 6 | **Reason** | the story says in one sentence why this matters |
| 7 | **Fair failure** | a failure means a quick retry with nothing lost |
| 8 | **Length** | 2–5 minutes |
| 9 | **Payoff** | a reward, a new area, or a visible change in the world |
| 10 | **Fallback** | it works with 1 player and with 3 |

A main-quest step needs **14 or more of 20**. Below that, apply section 5 again.

**Score honestly.** The score exists to find weak steps, not to pass them. Calibration:
- **"Talk to NPC" or "walk to X"** alone: Verb 0, Novelty 0, Co-op 0. It can never reach 14. It is
  a transition, not a main step: fold it into the step it leads to, and score that one.
- **A puzzle whose answer is printed** in the dialogue, a sign next to it, or the goal text is not
  a puzzle: Verb 1, Novelty 0. Put the clue somewhere players must find, hear or combine: a melody
  played once, a picture in another room, each journal holding a part.
- **Riddles (M6) - lint v3.3 checks 1-4:**
  1. The right answer is not in the question, the step text or the chapter's dialogue
     ("Что я люблю? Тот, кто стащил **мёд**, знает" → Мёд is no riddle).
  2. The answer is not a name from the story: "Кто от бабушки ушёл?" → Колобок, "Кто ты?" → Я Колобок.
     Everyone knows it. Use a real folk riddle whose answer is outside the story (a stream, an echo,
     a shadow, a needle) and wrong answers of the same kind (Ручей / Ветер / Дождь, not Ручей / Заяц).
  3. A choice with no wrong button is a **decision**, not a riddle: every option needs a consequence
     (`flag`: another path, a reward, a fight), or make it a plain talk. "Поклониться / Попросить
     пройти" with the same result is 0.
  4. One riddle, one answer: don't reuse an answer in the world, and don't copy the template's.
  The tale's famous trick ("сядь мне на нос") is a decision with consequences (sitting = a fight
  or a chase), not a quiz with a printed answer.
- **Co-op 2** only when the *mechanic* needs a second player: two plates held at once, one player
  rows while another shoots enemies that really attack. A role that exists only in the text
  ("one rows, one watches for pikes", with no pikes in the game) or "the others watch" is 0.
- **Feedback 2** only when a counter is on the HUD (`setFlagProgress`), and every hit gives a
  sound and particles.
- **Length:** count real minutes. Walking 160 blocks takes 40 s, and a talk takes 20 s. A world
  under 40 minutes needs more content (twists, side quests, a richer finale), not longer walks. When the
  sheet asks a length (SIZE "~12 минут"), lint wants 70% of it instead of 40 (content-check reads SHEET.txt).
  lint estimates it (a mechanic step ≈ 1.5 min, a boss ≈ 2.5, a wave ≈ 1, a side quest 1.5–2, plus
  walking) and fails under 40. As a rule of thumb: per region 3–4 main steps with mechanics, one
  fight, two side quests.
- **Collectibles on the road** are walking, not exploring: Verb 0. Hide them off the road (behind a
  house, on a roof, under a tree, at a view point).
- **An answer standing next to the puzzle** (a lit fire beside each lever that must be on) is a
  printed answer: Verb 1, Novelty 0. Put the clue somewhere else: another room, the far side of a
  river, a sound.
- **A puzzle solved by trying every button** until one works is guessing, not thinking: Verb 1.
- **A timed co-op step** with no solo way in the code (one player can't walk between the places in
  time) is a lock: Fallback 0, and the story can't be finished alone. See 03, "Timed mechanics".
- **Fallback 2** only when the solo way is written in the mechanic's code, not just in the sheet.
Also check the **cost** of each mechanic in 03-mechanics.md. Prefer ★ and ★★ mechanics. Allow at
most one ★★★ mechanic in the whole world.

## 7. Theme seeds (pick one, or mix two)

1. **Journey to the Centre** (Verne): crater descent → lost in tunnels (guide and walker) →
   raft on an underground sea (boat plus defend) → giant beast → escape on rising lava (race).
2. **Koschei's Needle** (Russian tale): Baba Yaga's riddles → nested chase: hare, duck, egg,
   needle (each one a different mechanic) → Koschei boss, beatable only after the needle breaks.
3. **Treasure Island** (Stevenson): map pieces split between players → a tide that floods the
   path at night → mutiny fight at the stockade (hold the zone) → choice: share the treasure or not.
4. **The Haunted Manor** (mystery): find clues (collectibles) → choose the culprit in a form →
   at night ghosts appear only in the dark → light every room (switches, co-op).
5. **The Clockwork Town**: gears and levers (patterns) → two bells rung together → time stops
   (darkness, slowness) → restart the great clock with all players at their stations.
6. **The Frozen Pass** (polar expedition): a cold meter that drops in shelters → sled dogs (pets)
   → an ice bridge built with planks (builder and guard) → an avalanche race.
7. **The Argonauts** (Greek): rowing past the clashing rocks (timing) → harpies (archery) →
   soldiers growing from dragon teeth (waves) → the Fleece guarded by a sleeping dragon (sneak:
   whoever runs wakes it).
8. **The Desert Caravan**: a water supply (a resource meter) → a sandstorm (blindness, follow the
   lantern carrier) → a buried temple (lever patterns) → defend the caravan at the oasis.

## 8. Scenario sheet (fill this in before coding)

```
WORLD: <name>    THEME/SOURCE: <source and what you changed>    LANGUAGE: ru
PITCH: <2 sentences: who the players are, what they must do, why it matters>
FINALE: <the last challenge and which mechanics it combines>

REGION <n>: <place name>  (~<minutes> min)   NEW MECHANIC: <name>   FAMILY: <family>
  Arrival: <camp / NPC / what they say in one sentence>
  Steps:
    1. <short goal ≤ 8 words> — mechanic: <name> — co-op: <how 2–3 players share it> — solo: <fallback>
    2. ...
  Twist: <what changes mid-region, and which step or mechanic makes it happen> (goes into CHAPTERS[i].twist)
  Side quests: <1–2, each with a mechanic from a different family>
  Payoff: <reward> + <visible world change> + <gate opens>
  Score: <x/20 per main step>
```

Before you write any code, check the sheet (lint checks the twists, side quests per region and
the estimated length again once story.js is written): the main families of neighbouring regions are
different, at least 5 families appear across the world, every step has a co-op idea and a solo
fallback, every region has a twist and 1–2 side quests, at least 2 steps need two players by
their mechanic, and every main step scores 14 or more by the calibration in section 6.

## 9. A worked example (copy the shape, not the story)

A filled sheet that passes every check above. Look at **how** each co-op step needs a second
player by its mechanic, how each solo fallback is part of the code, and how every region has a
twist.

```
WORLD: Снежная Королева    SOURCE: Andersen, "The Snow Queen" (1844, free to use)   LANGUAGE: ru
PITCH: Kai has been taken to the Snow Queen's palace. His friends travel north through five lands
  to bring him home before his heart freezes for good.
FINALE: the ice palace: a word puzzle split between two halls (PUZZLE + COOP), the Ice Guardian
  who can be hurt only while two altars are held (FIGHT + COOP), the palace melts (STORY).

REGION 1: Сад волшебницы (~9 min)  NEW: M7 collectibles with a payoff  FAMILY: EXPLORE
  Arrival: camp; the old woman wants the guests to stay and forget why they came.
  1. Найди три розы под землёй — M7: 3 markers, each find shows a memory of Kai (found texts)
     — co-op: spread out, the locator shows the nearest — solo: same, 3 is few
  2. Встаньте на две розовые плиты — M2 two plates 24 blocks apart, held 2 s
     — co-op: NEEDS two players at once — solo: code checks min(2, players) plates
  Twist: the third rose wakes the spell: night falls and the garden gate locks (barrier);
     the plates glow only now (step 2 exists because of the twist).
  Side: M8 hit 4 targets on the garden walls (FIGHT/PUZZLE) for a better bow.
  Payoff: the spell breaks, flowers burst open (M19), gate 0 opens.
  Scores: 1 = 15, 2 = 16

REGION 2: Замок (~10 min)  NEW: M16 split paths  FAMILY: COOP
  Arrival: a crow leads to the castle; "Kai" may be the new prince.
  1. Откройте двери друг другу — M16: plate in the east wing opens the west door, and back
     — co-op: NEEDS one player per wing — solo: the first plate opens both doors
  2. Пройдите мимо спящей стражи — M12 sneak: anyone running wakes the guards, all go back
     — co-op: everyone must sneak — solo: same
  Twist: the prince is not Kai. The princess gives a warm coat and a lantern (rewards) and a
     carriage; the road north goes through the robbers' forest.
  Side: M6 riddle of the crow (talk choices) for a golden apple.
  Scores: 1 = 17, 2 = 15

REGION 3: Лес разбойников (~10 min)  NEW: M3 hold the zone + M4 waves  FAMILY: FIGHT
  Arrival: the carriage is stopped in the forest.
  1. Защитите карету — M3 + M4: stand in the circle round the carriage while robbers attack;
     more players inside = faster — co-op: one guards, one shoots archers — solo: slower fill
  Twist: in wave 2 the robber girl switches sides: she frees the reindeer (M20 pet) and opens a
     secret path north (barrier openFlag) instead of the main road.
  Side: M7 + M22 find 4 lost coins, buy a potion from the robber girl.
  Scores: 1 = 16

REGION 4: Лапландия (~10 min)  NEW: M23 cold meter + M14 light carrier  FAMILY: MOVE
  Arrival: the Lapp woman's hut; the polar night has begun.
  1. Дойдите до хижины финки — M23 cold rises outside fires; 3 fire pits on the way
     — co-op: share the fires — solo: same
  2. Проведите отряд сквозь пургу — M14: darkness for everyone farther than 6 from the lantern
     carrier; the carrier holds only the lantern, the others fight strays
     — co-op: NEEDS a carrier and a fighter — solo: the darkness is lighter and fewer strays
  Twist: the blizzard buries the road (barrier openBlock snow); the lantern finds the posts.
  Side: M21 a boat across the black lake for the Finn woman's herbs.
  Scores: 1 = 14, 2 = 17

REGION 5: Чертоги (~12 min)  NEW: word puzzle across two halls  FAMILY: PUZZLE (finale)
  Arrival: the palace gate, Kai sits on the frozen lake inside.
  1. Сложите слово «ВЕЧНОСТЬ» — letter buttons in two halls; letters must alternate between
     the halls within 5 s (M17 variant): the famous moment of the tale is something players DO
     — co-op: NEEDS one player per hall calling letters — solo: 20 s window to run between
  2. Победите Ледяного Стража — M4 boss, invulnerable (resistance) until both altars are held
     (M3) — co-op: two hold, one fights — solo: one altar is enough, slower
  Twist: the word unlocks the hall, but the Guardian rises from the throne.
  Payoff: victory: Kai is free, the palace thaws (M19: ice → water and flowers).
  Scores: 1 = 16, 2 = 16

CHECK: neighbours differ (EXPLORE, COOP, FIGHT, MOVE, PUZZLE); 6 families used; 4 steps NEED two
  players by their mechanic (1.2, 2.1, 4.2, 5.1), each with a solo fallback in code; a twist in
  every region; 1 side quest per region; ~51 minutes.
```

How it maps to code (05, 03): step 1.1 is a `flag` step whose mechanic counts the found roses
(or a `collect` side quest when it is optional); 1.2, 2.1, 2.2, 3.1, 4.1, 4.2 and 5.1 are `flag`
steps with one mechanic each; 5.2 is a `fight` step with a boss plus an altar mechanic; the crow's
riddle is a talk step with `choices`; each twist is a barrier with `openFlag`, a time change
(`world.setTimeOfDay`) or a FIGHTS entry with trigger "manual" started by a mechanic. Nothing
needs an engine change.
