# prompt-lang

**Question:** does qwen4 build better worlds when the agents' instructions are in English (`WF_PROMPT_LANG=en`)
instead of Russian? Texts for players stay Russian in both arms.

**Why:** the model reasons in English in every session (42 of 43 sessions with thinking, 2026-12-07/08), while the
instructions (planner, builder, stage prompts) were Russian and the guide, API.md and every FAIL line English. So the
agent translated its task, read English errors and answered in a mix (29 Russian, 14 English reports). Token cost is
not the reason: the same rules are 167 tokens in Russian and 153 in English on this tokenizer. No final lint line of
the last runs was about language; the failures were logic and geometry. So the effect, if any, should show as fewer
misread instructions: more PASS, fewer attempts per stage, shorter builds.

**What changed:** with `en`, the planner writes descriptions for builders in English (player texts in Russian), the
builder and every stage get English prompts, PLAN-SCHEMA.md is English, reports are English. `ru` is unchanged
(the staged prompts render byte for byte as before).

**Setup:** single builder, no review (the best setting in STATUS.md), 3 sheets × {ru, en} = 6 builds (cut from 12 on 2026-12-08: one of each is enough for a first answer),
alternating ru/en. About 6–10 hours with the local 35B model.

**Expect:** en ≥ ru in PASS; if en is not better, keep ru (the default) and drop this switch.

**Result:** (fill in: `./wf results --exp prompt-lang`, the `prompts` column splits the arms)

**Stopped after 3 builds (2026-12-08):** terem ru PASS (104 min, 159 turns), terem en PASS (56 min, 74 turns), sadko ru (ran its
90 minutes on the old fixed 40-minute playing-time rule, fixed in 026155d after this run's code). terem is no test of the
question (16 of 21 single builds of it passed before, 11-94 minutes), and one build per language tells nothing. The queue gave
way to `wordless`, the first test of the staged builder with the fixes of 2026-12-08. Repeat on the current code, with
sadko and khavroshechka, 2-3 builds per language.

