#!/usr/bin/env python3
"""Reviewer. One no-tools call of the model (thinking on) with a rubric; answer = JSON.
  pipeline/reviewer.py plan  <run dir>   -> <run>/review-plan-<n>.json     the plan before building (02 §6 checklist per step, sheet, kids, co-op)
  pipeline/reviewer.py world <run dir>   -> <run>/review-world-<n>.json    the built world (files from the slot or world.tar.gz) against the plan
Each issue names the stage that must fix it: planner | map | structures | story | step:<id> | fights | texts.
The score of a step is the 02 §6 checklist (10 questions x 0-2): verb, clarity, novelty, co-op, feedback, reason, fair failure,
length, payoff, fallback. Calibration rules of §6 are in the prompt (talk/walk alone = 0, printed answer = 0 ...)."""
import glob, json, os, re, subprocess, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib")); import wfenv  # noqa: E402
from llm import chat  # noqa: E402
V = os.path.dirname(os.path.abspath(__file__))
MODE, R = sys.argv[1], sys.argv[2].rstrip("/")
EFFORT = os.environ.get("REVIEW_EFFORT", "high")
S = wfenv.SLOT; ID = wfenv.ID
rd = lambda p: open(p, errors="replace").read() if os.path.exists(p) else ""
guide = rd(os.path.join(wfenv.ENGINE, "docs/worldbuilding/02-story-design.md"))
CHECK = guide[guide.index("## 6. Quality checklist"):guide.index("## 7. Theme seeds")]
# only the run's own plan (2026-12-06: the pb-plan fallback reviewed a v6 world against another world's plan)
plan = rd(R + "/plan.json") or "(у этого мира нет плана сценариста: оцени мир сам по себе, соответствие плану не проверяй)"; sheet = rd(R + "/sheet.txt")
# bench worlds are short on purpose (one region, ~12-15 min): the 40-minute rule of the guide does not apply here
SHORT = "Миры этого стенда нарочно маленькие (один регион, 12–15 минут): НЕ считай недостатком короткую длину мира и правило «40 минут» не применяй; вопрос length оценивай по длине шага, а не мира. "

def ask(system, user, max_tokens=24000):
    t = time.time()
    text, usage = chat([{"role": "system", "content": system}, {"role": "user", "content": user}], role="review", effort=EFFORT, max_tokens=max_tokens)
    return text, round(time.time() - t), usage

def parse(a):
    a = re.sub(r"<think>[\s\S]*?</think>", "", a)
    m = re.search(r"\{[\s\S]*\}", a)
    if not m: return None
    try: return json.loads(m.group(0))
    except ValueError:
        try: return json.loads(re.sub(r",\s*([}\]])", r"\1", m.group(0)))
        except ValueError: return None

FORMAT = """Ответь ТОЛЬКО JSON такого вида:
{"steps": [{"id": "<id шага плана>", "scores": {"verb": 0, "clarity": 0, "novelty": 0, "coop": 0, "feedback": 0, "reason": 0, "fair": 0, "length": 0, "payoff": 0, "fallback": 0}, "total": 0, "why": "<одно предложение>"}],
 "creativity": {"score": 0, "why": "<0-10: свои места, детали, характеры, загадка; не шаблонно>"},
 "issues": [{"severity": "high|medium|low", "stage": "<planner|map|structures|story|step:<id>|fights|texts>", "what": "<что не так, конкретно>", "fix": "<что сделать>"}],
 "verdict": "ok|fix"}
verdict = fix, если есть замечание high или шаг ниже 14 из 20. Не больше 8 замечаний, самые важные. Только по делу, без общих слов."""
# WF_PROMPT_LANG=en: the notes go to agents that work in English; the review itself stays the same (its scores are compared across runs)
if os.environ.get("WF_PROMPT_LANG", "ru") == "en": FORMAT += "\nWrite why, what and fix in English (quote texts for players as they are, in Russian)."

if MODE == "plan":
    system = SHORT + "Ты — строгий рецензент сценариев детских кооперативных миров Minecraft (2–3 игрока, дети 6+). Оцени ПЛАН до постройки. " \
             "Рубрика — чек-лист качества ниже (по 0–2 за вопрос, шаг основного задания должен набрать 14+ из 20), калибровка из него обязательна. " \
             "Проверь также: все пункты листа есть в плане и с той же механикой; соло-вариант каждого кооперативного шага реально выполним одним; " \
             "загадка настоящая (ответ не печатается, не имя из сюжета, неверные ответы того же рода); бои по правилам для детей; поворот меняет мир и порождает следующий шаг; " \
             "места конкретны и разные. Замечания по плану адресуй stage=planner.\n\nЧЕК-ЛИСТ:\n" + CHECK
    user = f"СЦЕНАРНЫЙ ЛИСТ:\n{sheet}\n\nПЛАН (JSON):\n{plan}\n\n{FORMAT}"
else:
    files = {}
    d = f"{S}/addon/{ID}_bp/scripts"
    if not os.path.isdir(d) and os.path.exists(R + "/world.tar.gz"):
        d2 = f"{wfenv.HOME}/review-worlds/{os.path.basename(R)}"; os.makedirs(d2, exist_ok=True); subprocess.run(["tar", "-xzf", R + "/world.tar.gz", "-C", d2]); d = glob.glob(d2 + "/addon/*_bp/scripts")[0]
    for f in ["map.js", "structures.js", "story.js", "mechanics.js"] + sorted(os.path.basename(x) for x in glob.glob(d + "/step_*.js")):
        files[f] = rd(f"{d}/{f}")
    pt = rd(R + "/playthrough.sh") or rd(f"{S}/tools/{ID}-playthrough.sh")
    lintw = rd(R + "/lint-final.txt")
    lintw = "\n".join(l for l in lintw.split("\n") if l.startswith(("FAIL", "warn")))[:4000]
    system = SHORT + "Ты — строгий рецензент готовых детских кооперативных миров Minecraft (движок worldkit). Мир уже прошёл автоматическую проверку (бот прошёл его до победы). " \
             "Оцени, КАК он сделан, по чек-листу ниже (0–2 за вопрос по каждому основному шагу, калибровка обязательна) и по соответствию ПЛАНУ сценариста: " \
             "всё ли из плана есть и сделано как задумано (места выглядят по описанию, персонажи говорят своим голосом, механика требует действий игроков, а не засчитывается сама), " \
             "работает ли соло-вариант в коде, понятны ли цели и тексты детям, нет ли упрощений плана. " \
             "Каждое замечание адресуй этапу, который должен исправить: map (map.js), structures (structures.js), story (story.js данные), step:<id> (код шага / прохождение), fights, texts (тексты story.js).\n\nЧЕК-ЛИСТ:\n" + CHECK
    body = "\n\n".join(f"── {k}\n{v[:30000]}" for k, v in files.items())
    user = f"ПЛАН (JSON):\n{plan}\n\nФАЙЛЫ МИРА:\n{body}\n\n── сценарий прохождения бота\n{pt[:6000]}\n\n── замечания lint\n{lintw}\n\n{FORMAT}"

n = len(glob.glob(f"{R}/review-{MODE}-*.json")) + 1
a, sec, usage = ask(system, user)
j = parse(a)
if j is None:
    a2, sec2, _ = ask(system, user + "\n\nВАЖНО: ответ — только JSON, без текста вокруг.")
    j = parse(a2); a, sec = a2, sec + sec2
out = {"mode": MODE, "effort": EFFORT, "seconds": sec, "usage": usage, "review": j, "raw": None if j else a[:6000]}
if j:
    st = j.get("steps") or []
    out["min_step"] = min((s.get("total") or sum((s.get("scores") or {}).values()) for s in st), default=None)
    out["mean_step"] = round(sum((s.get("total") or sum((s.get("scores") or {}).values())) for s in st) / len(st), 1) if st else None
    out["high"] = sum(1 for i in j.get("issues", []) if i.get("severity") == "high")
    if j.get("verdict") not in ("ok", "fix"):  # the model sometimes leaves it out: the rule of FORMAT
        j["verdict"] = "fix" if out["high"] or (out["min_step"] is not None and out["min_step"] < 14) else "ok"
json.dump(out, open(f"{R}/review-{MODE}-{n}.json", "w"), ensure_ascii=False, indent=1)
print(json.dumps({k: out.get(k) for k in ("mode", "effort", "seconds", "min_step", "mean_step", "high")} | {"verdict": (j or {}).get("verdict"), "creativity": ((j or {}).get("creativity") or {}).get("score")}, ensure_ascii=False))
