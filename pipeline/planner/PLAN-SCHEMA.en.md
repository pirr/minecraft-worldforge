# The world plan (PLAN.json) — the contract for everyone who builds the world

The scriptwriter writes the plan. From it others build: the map (map.js), the buildings (structures.js), the story
(story.js), the mechanics (mechanics.js) and the playthrough script. **The ids, coordinates and flags of the plan are a
contract**: the builders take them as they are and do not change them. Check: `node planlint.mjs PLAN.json` (FAIL lines
must be fixed, warn lines where you can).

Languages: descriptions for the builders in English; everything players read or hear in Russian (marked «ru» below).

Coordinates: the world is a strip of land along x (`land.x0..x1`, length 96–200), z from −50 to +50; the road runs along
z ≈ 0. A place (site) is a flat circle `{x, z, r}`: it must lie wholly on the land (`x0+r ≤ x ≤ x1−r`, `|z|+r ≤ 50`),
places do not overlap. A place's height is `base` (0 = grass level; 2–12 for a hillock or a platform).
Water (a pond, a stream, a lake) is a separate object `water`.
`build` — how the place is built: `hand` (its own building from the palette's blocks), `cottage` (a ready 7×7 cottage),
`tent` (a tent), `prefab:mansion` (a ready big manor). Different places — different ways and different blocks.

```jsonc
{
  "world": {
    "title": "<the world's title, ru>",
    "source": "<the tale/myth and what is taken from it>",
    "pitch": "<2 sentences: who the players are, what they do, why>",
    "tone": "<the voice of the texts: e.g. «warm and funny, the animals talk in sayings»>",
    "land": { "style": "<meadow|forest|birch|swamp|taiga|snow|desert|badlands|ash|cherry>", "x0": 0, "x1": "<96..200>" },
    "palette": ["<5+ different blocks for buildings, e.g. minecraft:spruce_planks, ...>"]
  },
  "sites": {                      // 4+ different places; camp is required
    "camp":   { "x": 0, "z": 0, "r": 10, "base": 0, "what": "<what stands here: buildings and things, 1–2 sentences>" },
    "<id>":   { "x": 0, "z": 0, "r": 0,  "base": 0, "what": "<...>", "build": "<hand|cottage|tent|prefab:mansion>" }
                                  // + "underwater": true - the place is fully underwater (one per world, only if the sheet has a sea/lake/underwater kingdom; r 8–12)
  },
  "water": [ { "id": "<id>", "kind": "<pond|river|lake>", "x": 0, "z": 0, "r": 0 } ],   // or []
  "npcs": {                       // 2+ characters
    "<id>": { "name": "<name, ru>", "site": "<site id>", "dx": 0, "dz": 0, "mob": "<who it is in the game: cat, wolf, donkey, chicken, villager_v2, iron_golem... npc only for a person no mob fits>", "character": "<personality in 5–10 words>",
              "greets": "<their first line, ru>", "role": "<what they give/ask>" }
  },
  "steps": [                      // the main steps in order (as in the sheet); each has its own flag
    {
      "id": "<id>", "sheet": "<the sheet item number: 1, 2, ...>", "mechanic": "<M1..M36 from catalog 03>",
      "flag": "<the step's flag>", "site": "<site id>", "npc": "<who gives the task, or null>",
      "short": "<the goal in up to 8 words for the sidebar, ru>",
      "story": "<1–2 sentences: why it matters in the story, ru>",
      "players": "<what players do with their hands, concretely>",
      "coop": "<what two/three do (each has a job)>", "needsTwo": true,
      "solo": "<how one player does it alone — as it will be in the code>",
      "feedback": "<sound/particles/counter on every success>",
      "details": { }              // per mechanic, see below
    }
  ],
  "fights": {                     // all fights (main, guards, finale)
    "<id>": { "site": "<site id>", "goal": "<the fight's goal besides «kill them all»>",
              "trigger": "<step|manual|auto>", "step": "<step id or null>",
              "waves": [ [ { "type": "<zombie|husk|drowned|skeleton|stray|spider|cave_spider|witch|slime|zombie_villager|bogged|breeze|pillager|magma_cube|silverfish>", "count": 2, "name": "<name, ru, or null>" } ] ],
              "boss": null,         // or { "type": "...", "name": "<ru>", "hp": 6..10, "phases": ["<what changes>"] }
              "spawnFrom": "<where they come from: 2 sides, from the forest, from across the river>",
              "arena": null }       // or { "ring": true, "r": 9, "wallHeight": 3, "gap": "<side of the opening>", "closes": true }
  },
  "riddles": [                    // all riddles - ONLY from docs/RIDDLES.md (question and answer from there; invent the wrong answers: of the same kind, but clearly not fitting the riddle)
    { "id": "<id>", "step": "<step id>", "npc": "<who asks>", "question": "<the riddle, ru>",
      "answer": "<the answer, ru>", "wrong": ["<a wrong one of the same kind, ru>", "<another, ru>"], "hint": "<where the hint is, if any, ru>",
      "opens": "<what the right answer opens>" }
  ],
  "twist": { "afterStep": "<step id>", "what": "<what happens>", "flag": "<the twist's flag>", "site": "<site id>",
             "change": "<what changes in the world: which blocks disappear/appear>", "why": "<which step exists because of it>" },
  "side": [ { "id": "<id>", "type": "<collect|kill|fight>", "n": 3, "item": "<what is collected, ru>", "site": "<site id>",
              "finds": [ { "site": "<id>", "dx": 0, "dz": 0, "where": "<what it is hidden behind>" } ],
              "guard": "<the id of the fight or riddle that guards it, or null>", "reward": "<the reward, ru>" } ],
  "finale": { "step": "<the finale's step id>", "what": "<the finale>", "change": { "flag": "<flag>", "site": "<id>", "blocks": 60,
              "what": "<what appears in the world>" }, "victory": "<the victory text, ru>" },
  "kit": ["<items at the start: bow, arrows...>"],
  "rewards": { "<step id>": "<the step's reward: items, armour>" },
  "coverage": { "<sheet item: 1, 2, ..., Twist, Side, Payoff>": "<step id / twist / side id / finale>" }
}
```

## details per mechanic (required fields)

| Mechanic | details |
|---|---|
| M1 lock and key | `key` (what key), `keySite`, `door` (what it opens) |
| M2 two keys | `kind` (lever/plate), `points`: [{site,dx,dz},{site,dx,dz}] — 6+ blocks apart; `windowSec` ≥ 1.5 × the walk between them (4.3 blocks/s) |
| M3 hold a zone | `zone`: {site, r}, `seconds`, `fight` (fight id) |
| M4 waves/boss | `fight` (fight id) |
| M5 lever pattern | `levers` (how many), `pattern` (which are on), `clueSite` (the clue in ANOTHER place), `clue` |
| M6 riddle | `riddle` (riddle id) |
| M7 finds | `n` (3+), `finds`: [{site,dx,dz,where,text}] — off the road, `guard` (fight id or null); `text` is ru |
| M8 targets | `n` (3+), `line`: {site,dx,dz} — where to shoot from, `targets`: [{dx,dz,dy}] from the line, each 8+ blocks away and out of reach on foot (over water / on a pillar) |
| M9 role tools | `tool`, `canDestroy`/`canPlaceOn`, `who` |
| M11 parkour | `checkpoints` (how many), `over` (over what) |
| M12 sneak past | `guardian`, `rule` |
| M13 carry a relic | `relic`, `from`, `to`, `attackers` (fight id) |
| M14 light bearer | `site` (the dark place), `radius` |
| M15 guide and walker | `tiles`, `clueFor` |
| M16 split paths | `sides`: [{site,...},{site,...}] |
| M17 melody | `notes` (8–10: the melody's length), `buttons` (4–5 note buttons and how they stand; notes repeat in the melody, each at most 3 times), `where` (where the melody is heard) |
| M18 choice | `options`: [{label, consequence}] (each with its own consequence; label is ru) |
| M19 the world changes | `change` (as in finale.change) |
| M20 pet | `pet` |
| M21 boat | `from`, `to` |
| M22 shop | `tokens`, `goods` |
| M23 meter | `meter`, `refill` |
| M24 night | `what` |
| M25 contest | `contest` |
| M26 ready building | `building`, `inside` |
| M27 switch path | `stones`, `guideSite` |
| M28 switch arrow | `walls` |
| M29 hot and cold | `spot` [x, z] (hidden off the road, 15–30 blocks from the step's marker) |
| M30 animal trail | `trail` [[x, z], ...] 5–8 marks 4–7 blocks apart, leading off the road |
| M31 trial vault | `site`, `key` (where players get the trial key: an NPC, an M33 pot, a fight) |
| M32 sculk path | `site`, `sensors` (3–6), `start` (where it sends players back); the path's end 9+ blocks from sensors |
| M33 smash the pots | `site`, `pots` (4–6), `find` (what the right pot holds); broken by arrows |
| M34 bookshelf code | side quest only: `shelves` (1–3), `clue` (where the pattern is shown) |
| M35 lamps that remember | `site`, `lamps` (3–5), `rule` (light them all, or "a button toggles its lamp and the next") |
| M36 movement kit | `tool` (wind_charge, slime, bubble_lift, powder_snow+boots, ender_pearl, minecart), `from`, `to` |
