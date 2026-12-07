# staged-review-sheets

**Question.** Does the staged builder with the review reach PASS on sheets other than Teremok (Sadko, Khavroshechka,
Bremen), and how varied are the worlds?

**What changed** (after the Sadko build 1207-1903, BUILDS: the bot won it, the final verify failed on lint lines no
stage was asked to fix):
- a failed final verify sends its lint lines to the stage that fixes them, then verifies again;
- step gates lint the playthrough of the steps so far (walk/stand targets);
- "group has no HANDLERS" goes to the step the group is named after;
- lint: pressed buttons with an empty handler that no code reads fail;
- texts check scans JS strings in order, allows lore lines, shows context;
- guard: no renamed copies of engine files.

**Expect.** Sadko PASS (it was one lint round away); at least 2 of 3 PASS.

**Runs:** one per sheet (a first look, not a claim: the README of experiments asks for 3).

## Results
(filled after the queue)
