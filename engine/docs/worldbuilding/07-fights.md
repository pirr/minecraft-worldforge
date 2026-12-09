# 07 — Fights: waves, bosses, arenas (combat.js)

**Read this when:** you add or tune a fight. **At the end:** on the test server, the monsters reach
the bot within about 10 s (`dbg.sh mobs`), and the fight can be won and resumed.

## Fight data (story.js `FIGHTS`)

```js
const ring = (x, z, r, n) => Array.from({ length: n }, (_, i) => [x + r * Math.cos((i / n) * 2 * Math.PI), z + r * Math.sin((i / n) * 2 * Math.PI)]);
export const FIGHTS = {
  pier: {
    land: 0, trigger: "step",            // "step": its main step is active and a player comes near
                                         // "auto": a player comes near (after the start)
                                         // "side": its side quest was taken and a player comes near
                                         // "manual": startFight("pier") from a mechanic
    center: [96, 30], radius: 20, night: true,   // night: it gets dark for the fight, day after
    spawns: ring(96, 30, 12, 8),         // [x, z] points 10-28 blocks from where players stand
    waves: [
      [{ type: "drowned", count: 3 }, { type: "skeleton", count: 1 }],
      [{ type: "skeleton", rider: "skeleton_horse", name: "§8Всадник" }, { type: "husk", count: 2 }],
      [{ type: "zombie", name: "§4Капитан", hp: 4, equip: [["slot.armor.head", "iron_helmet"]] }],
    ],
    after: "§aПирс отбит!",              // told to everyone when it is won
  },
  guardian: {
    land: 2, trigger: "step", center: [420, 0], radius: 14,
    arena: { barrier: "hall", entry: [420, -10], r: 13 },   // a BARRIER that closes behind the party
    spawns: ring(420, 0, 8, 6),
    boss: { type: "stray", name: "§bЛедяной Страж", hp: 10, at: [420, 6],
      phases: [{ at: 0.6, msg: "Страж зовёт метель!", adds: [{ type: "stray", count: 2 }] },
               { at: 0.3, msg: "Страж в ярости!", effects: [["speed", 0]] }] },
  },
};
```

- `hp: n` adds `health_boost` level n-1, which is +4 HP per level. A boss also gets one spawn
  instead of scaled counts.
- Counts scale with players: ×(1 + 0.5 × (players − 1)).
- Undead get fire resistance (so they don't burn at dawn), and `doMobSpawning` is off, so every
  monster is yours (tag `<p>_mob`). Check mob ids: `lookup.mjs entity <text>`; lint checks them.
- Mob numbers (HP, speed, how far they notice players): `node tools/worldkit/lookup.mjs mob skeleton`,
  or the full table in `reference/mobs.md`.

## Boss moves: fights children can read (engine bossmoves.js)
A boss that only walks up and hits is a slugfest: children can't see what to do and die. Give it
**moves it shows before they land** and **windows when it can be hurt**:
```js
boss: {
  type: "cdy:zmeya", name: "§4Мать-змея", at: [x, z],
  moves: ["charge", "charge", "slam"], every: 4,      // in turn, one every 4 s; or { kind, ...options }
  heads: { type: "cdy:head", count: 3, name: "§cГолова" },   // weak points (a many-headed boss)
  respawn: [x, z],                                    // the fallen come back here, at the arena's edge
  heal: { id: "bread", n: 3 },                        // food in the middle at every phase
  phases: [{ at: 0.5, msg: "Змея зовёт змеёнышей!", adds: [{ type: "cdy:zmeyka", count: 2 }] }],
}
```
- **slam**: a red circle under a player for 1.5 s, then a blow there; after it the boss is stuck (window).
- **breath**: a line of fire from the boss or a head; step aside or hide behind a pillar (it shields
  you). A head that breathed sinks tired: hit it then.
- **charge**: a glowing line, then a dash along it; it hits a wall: stunned for 6 s (window), a miss
  gives a short one. Build walls and inner walls to lure it into.
- The boss is guarded (can't be hurt) outside its windows; with heads it is guarded until every head
  is cut, then open for good. While it is open its name shows "(бей!)" and green sparks rise.
- It has no melee hits of its own (all damage comes from shown moves); a move hits at most 3 hearts.
- If the party leaves the land for 30 s the fight stops, and the boss comes back with the health it had.
- Make the boss a `patterned` mob and its heads `head` mobs: `node tools/worldkit/mob.mjs <id> chudo
  --model chudo --heads 0 --as patterned`, `... head --model head --as head`.
- lint: unknown move, a hit over 6, a warning shorter than 1 s, `respawn` outside the arena fail;
  a boss without moves or without `respawn` warns. On the test server `dbg boss` shows the body's and
  each head's health, guarded or OPEN, and the move in progress.

## Your own monsters (a model of the story's own creature)
When the story needs a creature the game doesn't have (a many-headed Chudo-yudo, a giant serpent),
add a **generated mob**: our own model, texture and animations, with no download and no licence
question. It shows on the consoles (checked on PS5 and Switch).
```bash
node tools/worldkit/mob.mjs <id> chudo6 --model chudo --heads 6 --as boss --name "Шестиглавое Чудо-юдо"
node tools/worldkit/mob.mjs <id> zmeya --model serpent --segments 10 --name "Змея"
node tools/worldkit/mob.mjs <id> --list                       # models, and the world's mobs
```
- Its id is `<prefix>:<mob>`; use it in FIGHTS like any mob: `boss: { type: "cdy:chudo6", ... }`.
  Phases, `hp`, names and scaling work as for vanilla mobs.
- `--as monster` (attacks players), `boss` (heavier, no knockback), `idle` (never attacks);
  `--health`, `--damage`, `--speed`, `--scale`. Models: `chudo --heads 1..12`, `serpent --segments 4..16`
  (`tools/worldkit/mobs/models.mjs`; a new model is a function there).
- The first mob makes the world's resource pack `addon/<id>_rp`, mounts it in docker-compose.yml and
  makes players download it (`TEXTUREPACK_REQUIRED`). Consoles ask once to download it: say yes.
- Look at a model without the game: `node tools/worldkit/mobtest/render-geo.mjs
  addon/<id>_rp/models/entity/<mob>.geo.json addon/<id>_rp/textures/entity/<mob>.png /tmp/mob.png`.
- lint checks every own mob has a model, texture, animations and a name, and that the pack is mounted
  and required. Keep it child-friendly: a boss `--damage` of 6–8, helpers 3–4.

## What makes a fight work (all built into the engine)

1. **Spawn near the players.** Vanilla monsters notice players only within about 16 blocks
   (zombies 35), and only in sight. `wavePoints()` uses the fight's spawn points within 28 blocks of
   a player, or else a ring 14 blocks around the players. Spawning in a non-ticking chunk throws,
   so each mob tries up to 4 points.
2. **Bring stragglers.** `huntTick()` runs every 2 s. A monster farther than 14 blocks from every
   player for 8 s, or farther than 32 blocks at once, is teleported to 10 blocks from the nearest
   player, on its own side, with a puff of smoke. A rider moves with its mount.
3. **Don't provoke with damage.** `applyDamage` with a player as the damager knocks the monster
   **away** from them. `Entity.target` cannot be read in the stable API (it is undefined).
4. **Make the last ones easy to find:** particles over the last 3, the locator mark on the
   nearest enemy, and "врагов: N" on the sidebar.
5. **Pause, don't reset.** Players more than radius+24 away for 30 s pause the fight
   (`stopFight`). Coming back resumes **the same wave** (`resumeAt`).
6. **Clean up strays.** A monster that belongs to no running fight (its chunk unloaded, or from
   before a restart) is removed when seen twice, 5 s apart (`sweepStrays`).
7. **"Invalid" is not "dead".** An entity in an unloaded chunk has `isValid === false`. It may come
   back later; the sweeper handles that.
8. **Arenas:** the barrier closes at the start, players of that land are pulled inside, the boss
   is leashed to the arena, and the barrier opens on win or pause (through barrier sync, 06).
   **The arena kit (M4): declare it once, name it in the fight.** structures.js `export const ARENAS = { hall: arena(cx, cz, r) }`
   (build.js; gap "w" by default - the side players come from), story.js `FIGHTS.hall = { land, trigger, arena: "hall", waves }`
   with no center, radius or spawns: the engine adds the ring to STRUCTURES, the barrier `arena_hall` to BARRIERS and the
   fight's numbers from the arena, so the fight and its walls always agree. Its ring wall stands on the ground at every
   block and its barrier sits in the gap. By hand it is a **closed ring**: walls 2+ high or a fence (`ring` + `ringGap`), with the
   barrier in its only gap. lint v3.3 walks out from `center` with the barrier shut and fails if
   it gets further than `arena.r + 4`. A gate across the road in an open forest is not an arena:
   the pull-in then works as an invisible wall.

## Fights for children

- **Monsters:** zombie, husk, drowned, skeleton, stray, spider, cave spider, witch, slime, zombie villager,
  bogged (a mossy skeleton, poison arrows), breeze (jumps, blows players back with wind charges), pillager
  (crossbow), magma cube, silverfish (all checked to spawn on BDS 1.26.70, 2026-12-08).
  A named one makes a fine story enemy ("§8Волк" can be a husk). **Not:** vindicator, ravager,
  evoker, warden, wither, piglin brute — they hit for 10+ or are frightening; lint warns.
- **Bosses:** a witch, stray, skeleton or zombie with `hp: 6..10` and phases that add helpers.
- **Armour grows with the story:** the KIT is leather; give chainmail, then iron, in `REWARDS`
  every chapter or two (`armor: [["Chest", "chainmail_chestplate"], ...]`). lint warns when no
  reward has armour. A boss fight in leather is too hard for a child.

## Variety: not the same monsters in every world

Up to 2026-12-08 all 30 planned worlds fought zombies, skeletons, spiders and a witch (and their husk, drowned,
stray, cave spider skins); a child who played two worlds said "мобы опять одни и те же". planlint fails a plan
whose fights bring fewer than **2 kinds beyond those eight**, and warns below 4 kinds in all.
- Pick monsters from the story: a breeze for a wind spirit or a storm, bogged for a swamp or a drowned
  village, silverfish for a crumbling cellar, magma cubes for a smithy or a fire pit, pillagers for robbers
  with crossbows, slimes for a bog creature, a zombie villager for a cursed townsman.
- Each fight adds one new kind the player has not met yet in this world.
- A creature the game doesn't have (a dragon, a serpent): a generated mob (below).

## Enemies of a step (not a fight) stay for the whole step

Archers on a river bank, a guard at a gate: spawn them **once** when the step starts (or when a player comes
within reach of the step's place) and remove them when the step is done. Never spawn them while a player stands
on a spot and remove them when he steps off (2026-12-08 bremen bridge: the robbers appeared on each log and
vanished between logs - they flickered and threatened nothing). To make them dangerous only part of the time,
change what they do (look away, stop shooting: weakness, no bow), not whether they exist.

## Designing a good fight (02, 03)

- Give it a **goal** beyond "kill all": protect the villager, hold the altar (M3), destroy 3
  totems, survive until dawn, break the boss's shield by lighting pillars together.
- **Waves teach, then test:** wave 1 has easy melee, wave 2 adds archers, wave 3 brings a named
  leader with more HP.
- **Bosses telegraph:** a title and a sound before each phase ("Ведьма зовёт пауков!"). Each phase
  adds one new thing.
- **Co-op:** spawn from two sides so the team must split; give an archer role (an Infinity bow)
  and a melee role.
- **Fair for children:** no instant kills, camps nearby to respawn, keepInventory on, and pausing
  instead of resetting.

## Testing a fight (09)

```bash
tools/worldkit/dbg.sh -c mc-<id>-test fight pier     # start it by hand
tools/worldkit/dbg.sh -c mc-<id>-test mobs           # each monster: type, position, distance to nearest player
tools/worldkit/dbg.sh -c mc-<id>-test win            # kill this wave's monsters
```
Expect every distance to be at most 14 within about 10 s of a wave spawning. A monster that stays
at 20–30 means hunting is broken. A riderless horse standing still is fine.
