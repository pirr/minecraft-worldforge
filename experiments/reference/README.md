# reference — the measuring stick for the stable release

**Question:** how often does the pipeline build a playable world, on every example sheet, from ONE known code version?
Every later change (phase 1 helpers and auto-repair, phase 2 fallback ladder, a new model) is compared with this table.

**Setup:** the 6 example sheets x 3 builds, single builder (the best setting in runs of 2026-12-07..09), no review,
the model of `.env`. Only from a frozen copy: tag the commit (`git tag ref-<date>`), `./wf worktree ../worldforge-exp ref-<date>`,
then `./wf queue reference --bg` in that copy. Do not move the copy while the queue runs. Each run records `engine-sha.txt`
(the engine snapshot it was built and scored with): all 18 must show the same value.

**Look at:** verdicts (PASS / PLAYABLE-UNTESTED / BUILDS / BROKEN) per sheet; `checks.lint_failures` (blocking lint) and
`checks.quality_issues` (QUALITY lines: texts, riddle style, tuning - tools/worldkit/quality.mjs) separately; wall minutes.

**Release criteria (proposed, v0.2):** >= 70% PASS on blocking rules, 0 BROKEN, median <= 90 min.

**Results:** (after `./wf results --exp reference`)
