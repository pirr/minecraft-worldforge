# wordless — story through game mechanics

**Question:** does qwen4 build worlds whose story is carried by mechanics players read from the blocks
(M31-M36, tried with simulated Adventure players in tools/worldkit/nativetest), and do those worlds pass?

**Setup:** sheets `examples/sheets/koschei.txt` (sculk path, pots, wind charges up an oak, vault, lamps,
boss) and `examples/sheets/morozko.txt` (vault, powder snow + boots, lamps, pots, waves); staged builder,
one agent per place, plan review. 3 builds each, alternating.

**Look at:** verdicts; which M31-M36 the plan kept and whether each step's code uses the watched
fixtures (vault, sculk_sensor, decorated_pot, copper_bulb); lint lines about those mechanics; length of
the NPC texts; whether the places have the landmarks the sheet asks for.

**Results:** (after `./wf results --exp wordless`)
