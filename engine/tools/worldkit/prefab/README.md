# Ready-made buildings (prefabs)

`lib/<name>/` — one building each, ready for a world (03 M26):
- `<name>.mcstructure` — copied into a pack's `structures/prefab/`, placed whole by the engine (PREFABS);
- `<name>.json` — the same blocks as text (IBlockVolume); lint and `card.mjs` read it;
- `card.txt` — floors, rooms, openings, stairs, spots (dx dy dz from the corner) — what an author reads;
- `plan-<floor>.txt` — each floor as a map;
- `SOURCE.md` — where it comes from and the right to use it.

Buildings we use: vanilla structures cut out of a generated world, our own builds, and community builds
downloaded for personal, non-commercial learning (shulkr.com etc. give no licence: keep them in our private
worlds, never publish or share the files; `SOURCE.md` says where each came from).

## Importing a downloaded build (shulkr.com and others)
Download it on the site with its own button (any format it offers), then:
```bash
node tools/worldkit/prefab/import.mjs ~/Downloads/medieval-house.litematic medieval_house \
  --url https://www.shulkr.com/en/schematics/ioNMa8cYpKmX/medieval-house --author agustin123jr
```
- Formats: `.mcstructure` (Bedrock, used as is), `.schem` (WorldEdit, Sponge v2/v3), `.litematic`,
  `.nbt` (structure block / Create). Java blocks become Bedrock blocks through the GeyserMC mappings for
  Java 26.1 (MIT, fetched once into `~/.cache/worldkit-prefab`); blocks it cannot map turn into air and are
  listed (in `SOURCE.md` too). Jigsaw and structure blocks are dropped.
- Writes `lib/<name>/` like any prefab: `.mcstructure`, `.json`, `card.txt`, `plan-*.txt`, `SOURCE.md`.
  Java files need `mct` (Minecraft Creator Tools; `MCT=path` if not the bench's wrapper).
- Lost on the way: chest contents, sign texts, banner patterns, entities (item frames, armor stands) -
  put what the story needs back with FIXTURES/MARKERS. Read the card: builds made to look at often have no
  real doors or have 1-block gaps; check the rooms and openings before writing the chapter.
- Checked on BDS 1.26.63: a vanilla .nbt house, two .litematic and three .schem files placed block for block
  (the only differences are the game's own updates: wall posts, farmland, hoppers).

## Adding a building from a generated world
```bash
tools/worldkit/prefab/genserver.sh start [seed]                 # normal world, port 19442, prefabkit attached
tools/worldkit/prefab/genserver.sh cmd 'locate structure mansion'
tools/worldkit/prefab/genserver.sh cmd 'tickingarea add X0 0 Z0 X1 0 Z1 cut'   # load it (<= 100 chunks)
WAIT=30 tools/worldkit/prefab/genserver.sh cmd 'scriptevent pfk:probe X0 40 Z0 X1 140 Z1'   # box of built blocks
#   dump that box (the log lines "[pfk] ..." from BEGIN to END) into a file:
tools/worldkit/prefab/genserver.sh cmd 'scriptevent pfk:dump x0 y0 z0 x1 y1 z1'  # then: docker logs mc-prefab-gen | grep -a '\[pfk\]' | sed 's/.*\[pfk\] //' > dump.txt
node tools/worldkit/prefab/dump2volume.mjs dump.txt lib/<name>/<name>.json    # drops terrain and trees around it
mct buildstructure lib/<name>/<name>.json lib/<name>/<name>.mcstructure       # Minecraft Creator Tools
node tools/worldkit/prefab/card.mjs lib/<name>/<name>.json > lib/<name>/card.txt
node tools/worldkit/prefab/card.mjs lib/<name>/<name>.json --plan 0 > lib/<name>/plan-0.txt
tools/worldkit/prefab/genserver.sh stop
```
`pfk:place prefab:<name> x y z` places a pack structure on the generator server (to look at it).
