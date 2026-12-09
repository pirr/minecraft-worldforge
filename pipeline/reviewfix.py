#!/usr/bin/env python3
"""After a PASS, the world review's issues go to the agent that owns them (one cycle), then the independent check again.
  pipeline/reviewfix.py <model> <run dir>
The slot is clean after score.sh: the world is restored from world.tar.gz (new-world.sh for the service, then the run's files).
single builder : one fix session of a builder agent with the issues (pi, guard, verifygate, 40 min, must end VERIFY PASS);
staged : staged.py --only <stages with issues> with REVIEW_NOTES (each stage's agent gets its issues), then its final verify.
Then score.sh again (score-before-review.json kept) and a second world review (review-world-2.json).
If the check got worse (e.g. PASS -> BUILDS), the world before the fix is put back and there is no second review."""
import glob, json, os, shutil, subprocess, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib")); import wfenv  # noqa: E402
P = V = os.path.dirname(os.path.abspath(__file__))
M, R = sys.argv[1], sys.argv[2].rstrip("/")
S = wfenv.SLOT; ID = wfenv.ID; PFX = wfenv.PFX; NAME = wfenv.NAME
variant = open(R + "/variant.txt").read().strip()
rv = json.load(open(sorted(glob.glob(R + "/review-world-*.json"))[-1]))
issues = [i for i in ((rv.get("review") or {}).get("issues") or []) if i.get("severity") in ("high", "medium")]
log = lambda **k: (print(json.dumps(k, ensure_ascii=False), flush=True), open(R + "/review-fix.jsonl", "a").write(json.dumps(k, ensure_ascii=False) + "\n"))
if not issues or (rv.get("review") or {}).get("verdict") != "fix":
    log(event="no fix needed", verdict=(rv.get("review") or {}).get("verdict"), issues=len(issues)); sys.exit(0)
env = dict(os.environ)
sh = lambda c, t=3600: subprocess.run(["bash", "-c", c], cwd=S, capture_output=True, text=True, timeout=t, env=env)
# restore the world
sh(f"{P}/prep.sh"); o = sh(f"tools/worldkit/new-world.sh {ID} '{NAME}' {PFX}")
shutil.rmtree(f"{S}/addon/{ID}_bp", ignore_errors=True)
sh(f"tar -xzf {R}/world.tar.gz -C {S} && cp {R}/plan.json PLAN.json")
if os.path.isdir(R + "/stages"):  # staged: the playthrough fragments are rebuilt by staged7 from tools/play (kept in the tar? no: from the run's stage copies)
    pass
t0 = time.time()
if variant == "staged":
    by = {}
    for i in issues: by.setdefault(i.get("stage", "story"), []).append(i)
    json.dump(by, open(R + "/review-notes.json", "w"), ensure_ascii=False, indent=1)
    only = sorted({("step" if k.startswith("step:") else k) for k in by if k != "planner"})
    only = [k if k != "step" else ",".join(f"step{n:02d}-{s['id']}" for n, s in enumerate(json.load(open(R + "/plan.json"))["steps"]) if f"step:{s['id']}" in by) for k in only]
    log(event="staged fix", stages=only)
    # its own run dir (2026-12-07: in the build's dir the fix's stages overwrote the build's stage logs and events)
    RF = R + "/fix"; os.makedirs(RF, exist_ok=True)
    for f in ("plan.json", "sheet.txt", "variant.txt", "model.txt"):
        if os.path.exists(f"{R}/{f}"): shutil.copy(f"{R}/{f}", f"{RF}/{f}")
    r = subprocess.run(["python3", f"{V}/staged.py", M, RF, "--only", ",".join(only)], cwd=S, env={**env, "REVIEW_NOTES": R + "/review-notes.json", "TOTAL_MIN": "90"}, capture_output=True, text=True)
    open(R + "/review-fix-staged.log", "w").write(r.stdout[-20000:] + r.stderr[-5000:])
else:
    text = (f"""You improve a finished Minecraft Bedrock story world in the folder {S} (world id `{ID}`, prefix `{PFX}`, files addon/{ID}_bp/scripts/map.js, structures.js, story.js, mechanics.js and the playthrough script tools/{ID}-playthrough.sh). The bot already plays the world to victory. A reviewer found issues (below): fix them without breaking the rest and without simplifying the scriptwriter's plan (PLAN.json is a contract, do not change it). Texts for players stay in Russian; your report is in English. The engine's functions are in tools/worldkit/API.md (reading the engine's sources is blocked). The test server: only through tools/worldkit/verify.sh {ID} {PFX} (port {wfenv.TEST_PORT}); do not use docker, git, pkill.
The task is done only when tools/worldkit/verify.sh {ID} {PFX} prints VERIFY PASS (run it in the foreground with timeout 2400 on bash). At the end stop the bot and remove the test server (tools/worldkit/bot.sh stop, tools/worldkit/testserver.sh clean {ID}) and report briefly what you fixed.

THE REVIEWER'S NOTES:
""" if os.environ.get("WF_PROMPT_LANG", "ru") == "en" else f"""Ты дорабатываешь готовый сюжетный мир Minecraft Bedrock в каталоге {S} (мир id `{ID}`, префикс `{PFX}`, файлы addon/{ID}_bp/scripts/map.js, structures.js, story.js, mechanics.js и сценарий прохождения tools/{ID}-playthrough.sh). Мир уже проходится ботом до победы. Рецензент нашёл замечания (ниже): исправь их, не ломая остальное и не упрощая план сценариста (PLAN.json — контракт, его не меняй). Функции движка — в tools/worldkit/API.md (чтение исходников движка заблокировано). Тестовый сервер: только через tools/worldkit/verify.sh {ID} {PFX} (порт {wfenv.TEST_PORT}); не используй docker, git, pkill.
Задача выполнена, только когда tools/worldkit/verify.sh {ID} {PFX} печатает VERIFY PASS (запускай на переднем плане с timeout 2400 у bash). В конце останови бота и удали тестовый сервер (tools/worldkit/bot.sh stop, tools/worldkit/testserver.sh clean {ID}) и коротко отчитайся, что исправил.

ЗАМЕЧАНИЯ РЕЦЕНЗЕНТА:
""") + "\n".join(f"- [{i.get('severity')}] ({i.get('stage')}) {i.get('what')} → {i.get('fix')}" for i in issues)
    d = R + "/review-fix"; os.makedirs(d + "/session", exist_ok=True); open(d + "/prompt.txt", "w").write(text)
    genv = {**env, "GUARD_NO_ENGINE": "1", "GUARD_ROOT": S, "GUARD_ID": ID, "GUARD_PFX": PFX, "GUARD_LOG": R + "/guard-fix.jsonl", "SHEET_FILE": d + "/prompt.txt",
            "REVIEW_MODEL": wfenv.MODEL_REVIEW, "EARLY_VERIFY": "0"}
    r = subprocess.run(["timeout", "-k", "60", "2400", wfenv.PI, "--model", wfenv.pi_model(M), "--thinking", wfenv.THINKING_BUILDER, "-p", "--session-dir", d + "/session", "-e", f"{P}/guard.ts", "-e", f"{P}/verifygate.ts", "--no-context-files", text],
                       cwd=S, env=genv, stdin=subprocess.DEVNULL, capture_output=True, text=True)
    open(d + "/report.md", "w").write(r.stdout); open(d + "/stderr.txt", "w").write(r.stderr[-20000:])
log(event="fix agents done", minutes=round((time.time() - t0) / 60, 1))
FILES = ("score.json", "review-auto.txt", "lint-final.txt", "playthrough.sh", "world.tar.gz")  # the result of a build
for f in FILES:
    if os.path.exists(f"{R}/{f}"): shutil.copy(f"{R}/{f}", f"{R}/{f.replace('.', '-before-review.', 1)}")
r = subprocess.run([f"{P}/score.sh", R], env=env, capture_output=True, text=True); open(R + "/rescore-after-review.txt", "w").write(r.stdout[-4000:] + r.stderr[-2000:])
sc = json.load(open(R + "/score.json")); log(event="rescored", verdict=sc.get("verdict"), playthrough=sc.get("checks", {}).get("playthrough"))
# a fix that made the world worse is not kept: the world before it comes back (2026-12-07 terem: PASS -> BUILDS, 2 of 8
# playthrough steps). The fixed world stays as *-after-review.* for evidence; no second review of a world that is not kept.
RANK = ["PASS", "PASS-SIMPLIFIED", "PLAYABLE-UNTESTED", "BUILDS", "BROKEN", "TEMPLATE ONLY", "NOTHING"]  # INFRA: unknown, the fix is not kept
rank = lambda v: RANK.index(v) if v in RANK else len(RANK)
before = json.load(open(R + "/score-before-review.json")).get("verdict")
if rank(sc.get("verdict")) > rank(before):
    for f in FILES:
        b = f"{R}/{f.replace('.', '-before-review.', 1)}"
        if os.path.exists(f"{R}/{f}"): shutil.copy(f"{R}/{f}", f"{R}/{f.replace('.', '-after-review.', 1)}")
        if os.path.exists(b): shutil.copy(b, f"{R}/{f}")
    log(event="rolled back", verdict=before, fixed_verdict=sc.get("verdict")); sys.exit(0)
r = subprocess.run(["python3", f"{V}/reviewer.py", "world", R], env=env, capture_output=True, text=True); log(event="second review", out=r.stdout.strip()[-400:])
