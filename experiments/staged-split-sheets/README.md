# staged-split-sheets

**Question.** Does splitting the structures stage into one agent per place plus a quest-blocks agent make builds faster
and less likely to stop, without worse worlds?

**Why.** 2026-12-07/08, 138 agent runs of the staged builder: the structures stage took 357 of 752 agent minutes (47%),
hit the 150K context cap in 14 of 35 runs and failed its gate 22 times in 35. With its handoffs, 60% of the time.

**Change** (`WF_STRUCT_SPLIT=1`, pipeline/staged.py):
- `site <id>`: one agent per plan place but the camp writes `scripts/site_<id>.js` (`export function build()`, optional
  `PREFABS` and data for step code). Its gate: lint lines that are new since the agent started or name the place;
  quest blocks, steps and story are not its job.
- `quests`: one agent writes `scripts/quests.js` (FIXTURES, MARKERS, BARRIERS, WALLS) with all place files in its prompt;
  the old structures gate.
- `structures.js` is written by the bench from those files; lint is unchanged (checked: the split Bremen world lints the
  same as the original).
- handoffs, final repair and review fixes use one agent that may edit every `site_*.js` and `quests.js`.

**Compare with** staged-review-sheets (same sheets): minutes and calls per stage, context-cap and gate-fail counts,
verdicts, and the reviewer's notes on how the places look (risk: places that do not fit together).

**Results.** (after the runs)
