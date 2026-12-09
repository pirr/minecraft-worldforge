#!/usr/bin/env bash
# Build one world from a scenario sheet: planner -> builder(s) -> independent check -> (optional) review.
#   pipeline/build-world.sh <sheet.txt> <id> <Name> <prefix>
#     e.g. pipeline/build-world.sh examples/sheets/sadko.txt sadko Sadko sdk
#   env: WF_BUILDER=single (default: one builder agent) | staged (one agent per stage: map, structures, steps, story...)
#        WF_REVIEW=1   the reviewer checks the plan before building and the world after a PASS (one fix cycle each)
#        WF_PLAN_MIN   planner minutes (30), WF_BUILD_LIMIT builder seconds (5400), WF_STAGED_MIN staged total minutes (240)
# Result: runs/<date>-world-<id>/  score.json (verdict), world.tar.gz (the world), plan.json, transcripts.
# One build at a time (it uses the workspace and the test port).
set -uo pipefail
P=$(cd "$(dirname "$0")" && pwd); . "$P/lib/env.sh"
wf_need_model
SHEET=$(realpath "${1:?sheet file}"); ID=${2:?id (lowercase letters/digits)}; NAME=${3:?Name}; PFX=${4:?prefix (2-4 letters)}
[[ $ID =~ ^[a-z][a-z0-9]{1,20}$ ]] || { echo "bad id: $ID (lowercase letters and digits, 2-21 chars)"; exit 1; }
[[ $NAME =~ ^[A-Za-z0-9][A-Za-z0-9\ ]{1,30}$ ]] || { echo "bad Name: $NAME (latin letters, digits, spaces)"; exit 1; }
[[ $PFX =~ ^[a-z]{2,4}$ ]] && [ "$PFX" != exp ] && [ "$PFX" != tpl ] || { echo "bad prefix: $PFX (2-4 lowercase letters, not exp/tpl)"; exit 1; }
export PB_ID=$ID PB_NAME=$NAME PB_PFX=$PFX
# one model job at a time on this machine (all worldforge copies): wait here, before touching the workspaces
wf_lock_model "build $ID${WF_EXPERIMENT:+ (experiment $WF_EXPERIMENT)}"
trap 'wf_llm_stop; wf_unlock_model' EXIT
# stopped (./wf stop, the studio): remove this build's test server, nothing else
trap 'docker rm -f "mc-$ID-test" >/dev/null 2>&1; exit 143' TERM INT
R=$WF_RUNS/$(date +%m%d-%H%M)-world-$ID; [ -e "$R" ] && R=$R-$(date +%S)
mkdir -p "$R/planner/session"
echo "run folder: $R"; [ -n "${WF_RUN_DIR_FILE:-}" ] && echo "$R" >"$WF_RUN_DIR_FILE"
# phases: on the terminal/log and in the run (the studio shows them for builds it did not start)
mark() { echo "== $(date '+%T') $*" | tee -a "$R/phases.txt"; }
wf_run_info "$R" "$SHEET"
# the engine of this run: a snapshot taken now; the workspace, the stages and score.sh all use it, so an engine commit (or an
# uncommitted edit) in this tree during the run changes neither the build nor its check (2026-12-09: morozko 1209-0622 and
# koschei 1209-0249 failed "engine files differ" because score.sh compared with a template changed during the run)
wf_engine_snapshot "$R" || { echo "could not snapshot the engine"; exit 1; }
# the agent's model list follows this build's settings (a queue line may change the model, the URL or the context)
python3 "$P/lib/gen-models.py" >/dev/null || { echo "could not write the model list"; exit 1; }
wf_llm_start || { echo "the model server did not start"; exit 1; }
wf_run_info_server "$R"

# ── planner workspace: only what the planner needs ──
PW=$WF_PLAN_WS; wf_rm "$PW"; mkdir -p "$PW/docs"
python3 - "$SHEET" "$PW/SHEET.txt" <<'PY'
import sys; s = open(sys.argv[1]).read()
open(sys.argv[2], "w").write((s.split("СЦЕНАРНЫЙ ЛИСТ:", 1)[1] if "СЦЕНАРНЫЙ ЛИСТ:" in s else s).strip() + "\n")
PY
cp "$PW/SHEET.txt" "$R/sheet.txt"
D=$WF_ENGINE/docs/worldbuilding
cp "$D/02-story-design.md" "$PW/docs/"
# the world must read without words: the planner gets that section of 08 with its story rules
python3 - "$D/08-players.md" "$PW/docs/02-story-design.md" <<'PY'
import sys; s = open(sys.argv[1]).read(); i = s.find("## The world tells it without words"); j = s.find("\n## ", i + 5)
if i >= 0: open(sys.argv[2], "a").write("\n\n" + s[i:j if j > 0 else None].strip() + "\n")
PY
python3 - "$D/03-mechanics.md" "$PW/docs/03-mechanics.md" <<'PY'
import re, sys; s = open(sys.argv[1]).read()
i = s.index("## Summary table"); j = s.index("## The hooks every mechanic uses"); k = s.index("## Recipes")
body = re.sub(r"```.*?```", "", s[k:], flags=re.S)
open(sys.argv[2], "w").write("# 03 — Mechanics catalog (for planning: what players do; code is the builders' job)\n\n" + s[i:j] + re.sub(r"\n{3,}", "\n\n", body))
PY
python3 - "$D/07-fights.md" "$PW/docs/07-fights.md" <<'PY'
import sys; s = open(sys.argv[1]).read(); i = s.index('## Fights for children'); j = s.index('## Testing a fight')
k = s.index('## Fight data'); l = s.index('```js', k)
open(sys.argv[2], "w").write('# 07 — Fights (rules for planning)\n\n' + s[k:l] + s[i:j])
PY
# WF_PROMPT_LANG=en: the planner's instructions and the plan format in English (texts for players stay Russian)
EN=0; [ "$WF_PROMPT_LANG" = en ] && EN=1
if [ $EN = 1 ]; then cp "$P/planner/PLAN-SCHEMA.en.md" "$PW/docs/PLAN-SCHEMA.md"; else cp "$P/planner/PLAN-SCHEMA.md" "$PW/docs/"; fi
cp "$P/planner/planlint.mjs" "$PW/"
# riddle bank: riddles only from the bank; the last 8 used ones are not offered again (and fail planlint)
RECENT=$WF_HOME/recent-riddles.json
cp "$P/planner/riddles.json" "$PW/"; [ -f "$RECENT" ] && cp "$RECENT" "$PW/recent-riddles.json"
EN=$EN python3 - "$P/planner/riddles.json" "$RECENT" "$PW/docs/RIDDLES.md" <<'PY'
import json, os, re, sys
b = json.load(open(sys.argv[1])); rec = json.load(open(sys.argv[2])) if os.path.exists(sys.argv[2]) else []
n = lambda t: re.sub(r"\s+", " ", re.sub(r"[^а-яa-z0-9 ]+", " ", t.lower().replace("ё", "е"))).strip()
used = lambda r: any(n(r["key"]) in n(x) for x in rec)
L = ["# Народные загадки (бери загадку только отсюда)", "", "Вопрос пиши как здесь (можно в голосе персонажа: «Ква! ...»), ответ — первый из указанных.",
     "Неверные ответы придумай сам: того же рода, но такие, что к загадке явно не подходят (не другой корнеплод к «Сидит девица в темнице»).", ""]
if os.environ.get("EN") == "1":
    L = ["# Folk riddles (take a riddle only from here)", "", "Write the question as here, in Russian (it may be in the character's voice: «Ква! ...»); the answer is the first one given.",
         "Invent the wrong answers yourself, in Russian: of the same kind, but clearly not fitting the riddle (not another root vegetable for «Сидит девица в темнице»).", ""]
L += [f"- {r['q']} — **{r['a'][0]}**" for r in b if not used(r)]
open(sys.argv[3], "w").write("\n".join(L) + "\n")
PY
PTPL=$P/prompts/planner.txt; [ $EN = 1 ] && PTPL=$P/prompts/planner.en.txt
sed -e "s|{DIR}|$PW|g" "$PTPL" | python3 -c "import sys; t=sys.stdin.read(); print(t.replace('{SHEET}', open('$PW/SHEET.txt').read()))" >"$R/planner/prompt.txt"
echo "$WF_MODEL_PLANNER" >"$R/planner/model.txt"

plan_once() {  # $1 = prompt file, $2 = tag
  ( cd "$PW" && GUARD_NO_ENGINE=1 GUARD_ROOT=$PW GUARD_ID=plan GUARD_PFX=pln GUARD_LOG=$R/planner/guard.jsonl timeout -k 30 $(( ${WF_PLAN_MIN:-30} * 60 )) \
    "$PI" --model "wf/$WF_MODEL_PLANNER" --thinking "$WF_THINKING_PLANNER" -p --session-dir "$R/planner/session" -e "$P/guard.ts" --no-context-files "$(cat "$1")" </dev/null >>"$R/planner/stdout.txt" 2>>"$R/planner/stderr.txt" )
  echo "planner $2 exit $?" >>"$R/planner/log.txt"
}
mark "planner: writing the plan"
t0=$(date +%s); plan_once "$R/planner/prompt.txt" first
for fix in 1 2; do
  ( cd "$PW" && node planlint.mjs PLAN.json SHEET.txt ) >"$R/planner/planlint.txt" 2>&1 && break
  [ -f "$PW/PLAN.json" ] || echo "no PLAN.json" >>"$R/planner/planlint.txt"
  mark "planner: fixing the plan (try $fix)"
  if [ $EN = 1 ]; then
  { echo "You are the scriptwriter. The folder $PW holds the world plan PLAN.json (format docs/PLAN-SCHEMA.md, sheet SHEET.txt), but the check"
    echo "node planlint.mjs PLAN.json SHEET.txt does not pass it. Fix in PLAN.json what the FAIL lines point at (do not simplify the idea, the places or the texts;"
    echo "texts for players stay in Russian), run the check again and repeat until PLANLINT PASS. Work only in this folder. The check's output:"; echo; cat "$R/planner/planlint.txt"; } >"$R/planner/prompt-fix$fix.txt"
  else
  { echo "Ты — сценарист. В папке $PW лежит план мира PLAN.json (формат docs/PLAN-SCHEMA.md, лист SHEET.txt), но проверка"
    echo "node planlint.mjs PLAN.json SHEET.txt его не пропускает. Исправь в PLAN.json то, на что указывают строки FAIL (замысел, места и тексты не упрощай),"
    echo "запусти проверку снова и повторяй, пока не будет PLANLINT PASS. Работай только в этой папке. Вывод проверки:"; echo; cat "$R/planner/planlint.txt"; } >"$R/planner/prompt-fix$fix.txt"
  fi
  plan_once "$R/planner/prompt-fix$fix.txt" "fix$fix"
done
( cd "$PW" && node planlint.mjs PLAN.json SHEET.txt ) >"$R/planner/planlint.txt" 2>&1; pl=$?
echo $(( $(date +%s) - t0 )) >"$R/planner/wall-seconds.txt"
[ -f "$PW/PLAN.json" ] && cp "$PW/PLAN.json" "$R/plan.json"
if [ $pl != 0 ] || [ ! -f "$R/plan.json" ]; then echo '{"verdict": "PLAN-FAIL"}' >"$R/score.json"; echo "PLAN-FAIL: $(tail -1 "$R/planner/planlint.txt")"; exit 1; fi
mark "plan ok in $(cat "$R/planner/wall-seconds.txt") s: $(tail -1 "$R/planner/planlint.txt")"
python3 -c "
import json, os; f = '$RECENT'; r = json.load(open(f)) if os.path.exists(f) else []
r += [x.get('question', '') for x in json.load(open('$R/plan.json')).get('riddles') or []]; json.dump(r[-8:], open(f, 'w'), ensure_ascii=False, indent=1)"

# ── plan review: issues go back to the planner, one cycle ──
if [ "${WF_REVIEW:-0}" = 1 ]; then
  mark "reviewer: checking the plan"
  cp "$R/plan.json" "$R/plan-before-review.json"
  python3 "$P/reviewer.py" plan "$R" >>"$R/planner/log.txt" 2>&1
  rv=$(ls "$R"/review-plan-*.json 2>/dev/null | tail -1)
  if [ -n "$rv" ] && python3 -c "import json,sys; j=json.load(open('$rv')); sys.exit(0 if (j.get('review') or {}).get('verdict')=='fix' else 1)"; then
    { if [ $EN = 1 ]; then
      echo "You are the scriptwriter. The folder $PW holds your world plan PLAN.json (format docs/PLAN-SCHEMA.md, sheet SHEET.txt). A reviewer read it before the build and found issues (below)."
      echo "Fix the plan by the issues: strengthen the weak steps (scores by the checklist of docs/02-story-design.md §6), without simplifying the idea or dropping sheet items. The ids of places, steps and flags may stay."
      echo "Then run node planlint.mjs PLAN.json SHEET.txt until PLANLINT PASS. Texts for players stay in Russian. Work only in this folder. Answer briefly what you changed."; echo
      else
      echo "Ты — сценарист. В папке $PW лежит твой план мира PLAN.json (формат docs/PLAN-SCHEMA.md, лист SHEET.txt). Рецензент прочитал его до постройки и нашёл замечания (ниже)."
      echo "Исправь план по замечаниям: усиль слабые шаги (оценки по чек-листу docs/02-story-design.md §6), не упрощая замысел и не выбрасывая пункты листа. Id мест, шагов и флагов можно оставить."
      echo "Потом запусти node planlint.mjs PLAN.json SHEET.txt и добейся PLANLINT PASS. Работай только в этой папке. Ответь коротко, что изменил."; echo
      fi
      python3 -c "import json; j=json.load(open('$rv'))['review']; print(json.dumps({'steps':[{k:s.get(k) for k in ('id','total','why')} for s in j.get('steps',[])],'issues':j.get('issues',[])}, ensure_ascii=False, indent=1))"; } >"$R/planner/prompt-review.txt"
    plan_once "$R/planner/prompt-review.txt" review
    if ( cd "$PW" && node planlint.mjs PLAN.json SHEET.txt ) >"$R/planner/planlint-after-review.txt" 2>&1; then cp "$PW/PLAN.json" "$R/plan.json"; python3 "$P/reviewer.py" plan "$R" >>"$R/planner/log.txt" 2>&1
    else echo "plan after review fails planlint - keeping the plan before the review" >>"$R/planner/log.txt"; cp "$R/plan-before-review.json" "$PW/PLAN.json"; fi
  fi
fi

# ── builder ──
export PLAN_SRC=$R/plan.json SHEET_SRC=$R/sheet.txt
mark "builder (${WF_BUILDER:-single}): building the world"
if [ "${WF_BUILDER:-single}" = single ]; then
  RUN_DIR=$R "$P/builder.sh"
else
  "$P/prep.sh" >"$R/prep.txt" 2>&1 || exit 1
  echo "$WF_MODEL_BUILDER" >"$R/model.txt"; echo staged >"$R/variant.txt"; date -u +%FT%TZ >"$R/launched-at.txt"; tb=$(date +%s)
  ( cd "$PB_SLOT" && timeout -k 60 $(( ${WF_STAGED_MIN:-240} * 60 + 600 )) python3 "$P/staged.py" "$WF_MODEL_BUILDER" "$R" ) >"$R/staged.log" 2>&1; echo $? >"$R/exit-code.txt"
  echo $(( $(date +%s) - tb )) >"$R/wall-seconds.txt"
  python3 "$P/stagemetrics.py" "$R" >"$R/metrics.json" 2>&1
  "$P/score.sh" "$R"
fi

# ── world review: after a PASS, issues go to the stage that owns them (one cycle), then the check again ──
if [ "${WF_REVIEW:-0}" = 1 ] && grep -q '"verdict": "PASS' "$R/score.json" 2>/dev/null; then
  mark "reviewer: checking the world"
  python3 "$P/reviewer.py" world "$R" >>"$R/review.log" 2>&1
  [ "${WF_REVIEW_FIX:-1}" = 1 ] && python3 "$P/reviewfix.py" "$WF_MODEL_BUILDER" "$R" >>"$R/review.log" 2>&1
fi
v=$(python3 -c "import json; print(json.load(open('$R/score.json')).get('verdict'))" 2>/dev/null || echo "?")
mark "done: verdict $v - $R"
[ "${WF_PLAY:-0}" = 1 ] && [[ $v == PASS* ]] && "$P/play-world.sh" "$R"
true
