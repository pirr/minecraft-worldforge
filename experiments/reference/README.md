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

**Notes on the ref-1209b run (2026-12-09):**
- 3/18 khavro (`runs/1209-1457-world-khavro`) was disturbed: between 14:56 and 15:02 UTC a test in the main tree used the same
  container name (`mc-khavro-test`) and removed its test server three times; the builder agent restarted it and went on (a few
  minutes and some tool calls lost). Count its verdict, but note it; the guard against this is d1aed51 (not in ref-1209b).
- 2/18 sadko failed on an engine weakness (a world's own `onFightDone` replaced the campaign's), fixed in 6d52593 (not in ref-1209b).

### ref-1209b: Strata Balanced for 5 minutes at build 5 (2026-12-09 18:09-18:16)
At 18:09 strata/serve.sh started Strata 0.2.29 with the Qwen4-35B-A3B Balanced pack instead of Basalt NVFP4 (same port, key
and model name). It was ~10x slower here: decode 12-14 tok/s (Basalt 115-160), prompt reading ~240 tok/s, and no prompt
cache reuse between turns (/metrics "reused": 0), so a builder at 100k+ context would spend minutes per turn and every
build would hit the 90-min limit. At 18:16 serve.sh went back to Basalt by default and Basalt was restarted; the koschei
planner (5/18) lost one turn and went on. So the whole reference is on Basalt, except the koschei planner's first 3 turns.
From now on run-info.json records `model_server` (container and image) after the model server starts.
