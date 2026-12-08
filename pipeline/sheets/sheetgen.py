#!/usr/bin/env python3
"""Write one-level scenario sheets with the configured model (WF_MODEL_WRITER).
   pipeline/sheets/sheetgen.py <count> [--eval K] [--model <id>] [--seed 1]
   pipeline/sheets/sheetgen.py 1 --story my-story.txt [--title "Название"] [--mech M6,M17,M2,M4] --out sheets/
       a sheet from YOUR story (any length up to ~8000 characters; the first line is the title unless --title);
       --mech fixes the main-step mechanics (else picked at random: 3-4 + a fight)
Each sheet: one tale from tales.txt + 4-5 main-step mechanics from different families (at most one plate/lever-at-once
mechanic, always one fight), a twist, a side quest, a payoff. The first K sheets go to sheets/eval/ (held out).
examples/sheets/teremok.txt is the format example. Bad outputs are retried (format check below)."""
import json, os, random, re, sys

D = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(D), "lib")); import wfenv  # noqa: E402
from llm import chat  # noqa: E402
args = sys.argv[1:]
count = int(args[0]) if args and args[0].isdigit() else 10
opt = lambda k, v: args[args.index(k) + 1] if k in args else v
K, MODEL, SEED = int(opt("--eval", 0)), opt("--model", None), int(opt("--seed", 1))  # model: WF_MODEL_WRITER from .env unless --model
OUT = opt("--out", None)
rnd = random.Random(SEED)

MECH = {  # README §4: id -> (name, family); only cheap, reliable ones
    "M1": ("lock and key", "EXPLORE"), "M2": ("two levers/plates at once (solo: one is enough)", "COOP"),
    "M3": ("hold the zone against waves", "FIGHT"), "M4": ("waves in a walled arena / boss with phases", "FIGHT"),
    "M5": ("lever pattern, the clue is elsewhere", "PUZZLE"), "M6": ("riddle (talk choices, two wrong answers)", "PUZZLE"),
    "M7": ("three finds off the road, one guarded", "EXPLORE"), "M8": ("archery targets from a line, 8+ blocks", "FIGHT"),
    "M11": ("parkour over water with checkpoints", "MOVE"), "M13": ("carry the relic", "COOP"),
    "M14": ("light carrier in a dark cave", "COOP"), "M16": ("split paths: A opens B's door", "COOP"),
    "M17": ("sound sequence: repeat a melody on note blocks", "PUZZLE"), "M18": ("choice with a consequence", "STORY"),
    "M19": ("the world transforms", "STORY"), "M21": ("boat ride", "MOVE"),
    "M27": ("switch path: a guide raises the stones", "COOP"), "M28": ("arrow switch: a shot swaps the walls", "PUZZLE"),
    "M29": ("hot and cold: find a hidden treasure by hints", "EXPLORE"), "M30": ("the trail: marks appear one by one", "EXPLORE"),
    "M31": ("trial vault: a key opens it, each player gets loot", "EXPLORE"), "M32": ("sculk path: sneak or it hears you", "PUZZLE"),
    "M33": ("smash the pots with arrows: one hides the find", "EXPLORE"), "M35": ("lamps that remember: light all copper bulbs", "PUZZLE"),
    "M36": ("movement kit: wind charge, slime pad, bubble lift, powder snow and boots", "MOVE"),
}
tales = [l.split("|") for l in open(os.path.join(D, "tales.txt")) if l.strip() and not l.startswith("#")]
example = open(os.path.join(wfenv.ROOT, "examples", "sheets", "teremok.txt")).read().strip()

def pick():
    fight = rnd.choice(["M3", "M4", "M4"])
    rest = [m for m in MECH if m not in ("M3", "M4", "M19")]
    while True:
        ms = rnd.sample(rest, rnd.choice([3, 4]))
        fams = [MECH[m][1] for m in ms] + ["FIGHT"]
        if len(set(fams)) >= 4 and sum(m in ("M2",) for m in ms) <= 1: return ms + [fight]

def ask(prompt):
    return chat([{"role": "user", "content": prompt}], role="writer", effort="off", max_tokens=6000, temperature=0.8, model=MODEL)[0]

def ok(s, ms):
    need = ["WORLD:", "PITCH:", "SIZE:", "FINALE:", "REGION 1:", "Arrival:", "Twist:", "Side:", "Payoff:"]
    miss = [n for n in need if n not in s]
    steps = re.findall(r"^\s*(\d)\. .*?— (M\d+)", s, re.M)
    used = {m for _, m in steps}
    return (not miss and len(steps) >= 4 and set(ms) <= used), (miss, sorted(set(ms) - used))

os.makedirs(os.path.join(wfenv.SHEETS, "eval") if K else wfenv.SHEETS, exist_ok=True)
START = int(opt("--start", 0))  # tale index to start from
STORY = opt("--story", None)  # 2026-12-06: the user's own story instead of tales.txt
if STORY:
    txt = open(STORY).read().strip()
    tales = [[opt("--title", None) or txt.split("\n", 1)[0].strip(" #"), "сюжет автора ниже"]]
    START, count = 0, 1
for i in range(START, START + count):
    name, gist = [x.strip() for x in tales[i % len(tales)]]
    ms = opt("--mech", "").split(",") if opt("--mech", "") else pick()
    ms = [m.strip().upper() for m in ms if m.strip()]
    if any(m not in MECH for m in ms): sys.exit(f"unknown mechanic in --mech: {ms}; known: {' '.join(MECH)}")
    plan = "\n".join(f"  - {m}: {MECH[m][0]} ({MECH[m][1]})" for m in ms)
    src = f"по сказке «{name}» ({gist})" if not STORY else f"по истории «{name}» (её написал автор, держись её героев, мест и событий; где для игры чего-то не хватает — додумай в её духе):\n<<<\n{txt[:8000]}\n>>>\n"
    prompt = f"""Напиши сценарный лист короткого мира (ОДИН уровень, ~12 минут) для Minecraft Bedrock {src}
Строго в том же формате и того же объёма, что пример ниже: те же поля, шаги пронумерованы, у каждого шага «— M#: ...».
Основные шаги — ровно эти механики (порядок выбери по сюжету; бой — ближе к концу, после поворота):
{plan}
Обязательно: Twist (что меняется посередине и какой шаг его делает настоящим), Side (одно побочное задание другого вида,
находка под охраной или за загадку), Payoff (награда — броня получше кожаной, видимое изменение мира, победа).
Для каждого шага с двумя игроками напиши соло-вариант. Тексты детские, без жестокости. Монстры только: zombie, husk,
skeleton, stray, spider, slime, witch, drowned (можно назвать по сюжету). Без ворот: одна земля.
Ответь только листом, без пояснений.

ПРИМЕР:
{example}
"""
    for attempt in range(3):
        s = ask(prompt).strip().strip("`").strip()
        good, why = ok(s, ms)
        if good: break
        print(f"  retry {i}: missing {why}")
    sub = "eval" if i < K else ""
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower().encode("ascii", "ignore").decode()) or f"t{i % len(tales)}"
    path = opt("--file", None) or os.path.join(OUT or os.path.join(wfenv.SHEETS, sub), f"{i:03d}-{slug.strip('-') or 'tale'}.txt")  # --file: exact output path
    open(path, "w").write(s + "\n")
    json.dump({"tale": name, "mechanics": ms, "ok": good, "model": MODEL}, open(path[:-4] + ".json", "w"), ensure_ascii=False)
    print(f"{'ok ' if good else 'BAD'} {path}  {' '.join(ms)}")
