#!/usr/bin/env python3
"""Staged builder: the world built by agents one at a time, each with a fresh pi session and only the context
its task needs. The planner's PLAN.json is the contract between them. Stages and their gates (this script, not a model, decides):
  map         map.js                         geocheck + plan land/site lines + no lint errors
  structures  structures.js                  lint + plan: places built, keys/finds/targets at the plan's spots, twist/finale barriers
     or, with WF_STRUCT_SPLIT=1 (2026-12-08: one structures agent took 47% of all agent time and hit the context cap 14 times in 35):
  site <id>   scripts/site_<id>.js (one per plan site but the camp): the buildings of that place only
                                             lint lines that are new or name the site; nothing about quest blocks
  quests      scripts/quests.js              FIXTURES, MARKERS, BARRIERS (+ WALLS: walls that close a gate) - the old structures gate
     structures.js is then written by this script from those files; "structures" (handoffs, final repair, review fixes) is an
     agent that may edit every site_*.js and quests.js
  story       story.js                       lint + plan: NPCs, steps in order, fights, riddle, side quest, bow
  step <id>   scripts/step_<id>.js + tools/play/<nn>_<id>.sh (one per plan step)
                                             lint + plan lines of that step + the playthrough up to this step on a test server
  fights      story.js FIGHTS only           lint + plan fight lines + the whole playthrough
  texts       story.js texts only            the data except texts must stay the same; lint
  final       anything (fixer)               tools/worldkit/verify.sh PASS
A step stage that fails all its attempts is SIMPLIFIED (simplify_step: players only reach the step's place; PLAN.json and
<run>/simplified.json say so; verdict PASS-SIMPLIFIED) and the build goes on, instead of stopping there (WF_SIMPLIFY=0: stop).
mechanics.js is written by this script: it imports every step module and wires HANDLERS, TICKS, init and the flags
(a step module exports done() -> true when the players have finished; flags: { <twist/finale flag>: () => bool } for extra flags).
  pipeline/staged.py <model> <run dir with plan.json + sheet.txt> [--only stage,...]     env: PB_* (build-world.sh sets them)
"""
import json, os, re, shutil, signal, subprocess, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib")); import wfenv  # noqa: E402  paths and models from .env
from datetime import datetime
P = V = os.path.dirname(os.path.abspath(__file__))
MODEL, R = sys.argv[1], sys.argv[2].rstrip("/")
ONLY = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else None
# --from <label> (pipeline/resume.sh): the stages before <label> are done (the slot holds their state); build from <label> on
FROM = sys.argv[sys.argv.index("--from") + 1] if "--from" in sys.argv else None
S = wfenv.SLOT; ID = wfenv.ID; PFX = wfenv.PFX; NAME = wfenv.NAME
PORT = wfenv.TEST_PORT
SC = f"addon/{ID}_bp/scripts"; PT = f"tools/{ID}-playthrough.sh"
PLAN = json.load(open(R + "/plan.json")); SHEET = open(R + "/sheet.txt").read() if os.path.exists(R + "/sheet.txt") else ""
ATTEMPTS = int(os.environ.get("STAGE_ATTEMPTS", 3)); MAX_CTX = int(os.environ.get("STAGE_MAX_CTX", 150000))
MINUTES = {"map": 15, "structures": 30, "site": 12, "quests": 25, "story": 30, "step": 25, "fights": 20, "texts": 20, "final": 45}
SPLIT = os.environ.get("WF_STRUCT_SPLIT", "0") == "1"
# WF_PROMPT_LANG=en: the agents' instructions in English (texts for players stay Russian); prompt_en below
EN = os.environ.get("WF_PROMPT_LANG", "ru") == "en"
T = lambda ru, en: en if EN else ru
SITE_IDS = [k for k in PLAN.get("sites", {}) if k != "camp"]
T0 = time.time(); LIMIT_MIN = int(os.environ.get("TOTAL_MIN", 240))
ALLOW = [r"under 40 minutes", r"estimated playing time"]
os.makedirs(R + "/stages", exist_ok=True)

def log(**k):
    k["t"] = datetime.now().strftime("%H:%M:%S"); k["min"] = round((time.time() - T0) / 60, 1)
    print(json.dumps(k, ensure_ascii=False), flush=True); open(R + "/events.jsonl", "a").write(json.dumps(k, ensure_ascii=False) + "\n")
CUR = []
def killgroup(p):
    for sig in (15, 9):
        try: os.killpg(p.pid, sig)
        except ProcessLookupError: pass
        if sig == 15: time.sleep(2)
def sh(cmd, t=600):
    p = subprocess.Popen(["bash", "-c", cmd], cwd=S, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True,
                         env={**os.environ, "MC": f"mc-{ID}-test", "PREFIX": PFX}); CUR.append(p)
    try: o, _ = p.communicate(timeout=t); return p.returncode, o
    except subprocess.TimeoutExpired: killgroup(p); return 124, f"timeout after {t}s"
    finally: CUR.remove(p)
def stopped(*_):
    for p in list(CUR): killgroup(p)
    os._exit(143)
signal.signal(15, stopped)
rd = lambda p: open(p if p.startswith("/") else f"{S}/{p}", errors="replace").read() if os.path.exists(p if p.startswith("/") else f"{S}/{p}") else ""
def wr(p, t): open(p if p.startswith("/") else f"{S}/{p}", "w").write(t)
def src(p, cap=40000):
    """A stage file for a prompt. A generation loop is collapsed and a huge file is cut in the middle (2026-12-08 sadko: the
    structures agent wrote one 6-line block 5616 times, 3 MB; attempt 2 put it in its prompt and the agent could not start)."""
    t = rd(p)
    if len(t) <= cap: return t
    from collections import Counter
    n = Counter(l.strip() for l in t.split("\n") if len(l.strip()) >= 25)
    loop = {l for l, c in n.items() if c >= 30}
    out, seen, cut = [], Counter(), 0
    for l in t.split("\n"):
        k = l.strip()
        if k in loop:
            seen[k] += 1
            if seen[k] > 1: cut += 1; continue
        out.append(l)
    t2 = "\n".join(out)
    if len(t2) > cap: t2 = t2[:cap * 3 // 5] + f"\n/* ... {len(t2) - cap} characters cut ... */\n" + t2[-cap * 2 // 5:]
    return T(f"/* [стенд: файл {len(t) // 1024} КБ; {cut} повторов одних и тех же строк убрано - перепиши файл, каждую запись один раз] */\n",
             f"/* [bench: the file is {len(t) // 1024} KB; {cut} repeats of the same lines left out - rewrite the file with each entry once] */\n") + t2
def loops():
    """FAIL lines for content files with a line repeated 30+ times: a generation loop, not content."""
    from collections import Counter
    out = []
    files = [f"{SC}/{f}" for f in os.listdir(f"{S}/{SC}") if re.fullmatch(r"(map|structures|story|quests|site_\w+|step_\w+)\.js", f)] if os.path.isdir(f"{S}/{SC}") else []
    files += [f"tools/play/{f}" for f in os.listdir(f"{S}/tools/play")] if os.path.isdir(f"{S}/tools/play") else []
    for f in files:
        c = Counter(l.strip() for l in rd(f).split("\n") if len(l.strip()) >= 25)
        l, k = c.most_common(1)[0] if c else ("", 0)
        if k >= 30: out.append(f"FAIL {f}: the line `{l[:100]}` is there {k} times - a generation loop, not content. Rewrite the file with each entry once")
    return out
short = lambda s, n=2400: s if len(s) <= n else s[:n // 2] + "\n...\n" + s[-n // 2:]
def section(doc, start, stop=None):
    s = rd("docs/worldbuilding/" + doc); i = s.find(start)
    if i < 0: return ""
    j = s.find(stop, i + 3) if stop else -1
    return s[i:j if j > 0 else None].strip()
def api(*secs):  # parts of tools/worldkit/API.md (## <file>.js sections)
    s = rd("tools/worldkit/API.md"); out = []
    for sec in secs:
        i = s.find(f"## {sec}")
        if i >= 0: j = s.find("\n## ", i + 3); out.append(s[i:j if j > 0 else None].strip())
    return "\n\n".join(out)
J = lambda o: json.dumps(o, ensure_ascii=False, indent=1)
STEPS = PLAN["steps"]

# ── split structures: site_<id>.js per place + quests.js, structures.js written from them ──
def split_world(): return os.path.exists(f"{S}/{SC}/quests.js")
def site_files(): return sorted(f for f in os.listdir(f"{S}/{SC}") if re.fullmatch(r"site_\w+\.js", f))
def site_card(f):
    """A site module for a prompt that only reads it (the quests stage): its comments and data, the bodies of its functions left
    out. 2026-12-09 wordless koschei: the whole site code was ~50 KB of the 97 KB quests prompt and the stage hit the context cap
    in 22 minutes; the quests agent needs the places (exported points, the header card), not the blocks."""
    t, out, i = rd(f"{SC}/{f}"), [], 0
    lines = t.split("\n")
    while i < len(lines):
        l = lines[i]
        if re.match(r"(export\s+)?(async\s+)?function\s+\w+", l):
            depth, j = 0, i
            while j < len(lines):
                depth += lines[j].count("{") - lines[j].count("}")
                if depth <= 0 and "{" in "".join(lines[i:j + 1]): break
                j += 1
            out.append(l.split("{")[0].rstrip() + " { /* body left out - read the file if you need it */ }")
            i = j + 1; continue
        if not re.match(r"import\s", l): out.append(l)
        i += 1
    return "\n".join(out)
STRUCT_FILES = [rf"{SC}/structures\.js", rf"{SC}/site_\w+\.js", rf"{SC}/quests\.js"]
def aggregate():
    """structures.js of a split world: the camp, each site module's build() and PREFABS, quests.js's quest blocks and WALLS."""
    st = PLAN["world"]["land"]["style"]
    mods = [(f[5:-3], "S_" + f[5:-3]) for f in site_files() if f[5:-3] in PLAN["sites"]]
    # only the names a file exports: lint fails on a module member that is not there (e84a9ec)
    has = lambda f, name: re.search(rf"export\s+(const|let|function)\s+{name}\b|\bas\s+{name}\b|export\s*{{[^}}]*\b{name}\b", rd(f"{SC}/{f}")) is not None
    q = lambda name: f"Q.{name}" if has("quests.js", name) else None
    wr(f"{SC}/structures.js", "// CONTENT written by the staged builder - do not edit: each place is built by its own site_<id>.js, the quest\n"
       "// blocks (FIXTURES, MARKERS, BARRIERS, WALLS) are in quests.js.\n"
       'import { SITES } from "./geo.js";\nimport { camp } from "./build.js";\nimport * as Q from "./quests.js";\n'
       + "".join(f'import * as {v} from "./site_{k}.js";\n' for k, v in mods)
       + f'export const STRUCTURES = [\n  [SITES.camp.x, () => camp("camp", "{st}")],\n'
       + "".join(f"  [SITES.{k}.x, {v}.build],\n" for k, v in mods)
       + (f"  ...{q('WALLS')},\n" if q("WALLS") else "") + "];\n"
       + "export const PREFABS = [" + ", ".join(f"...{v}.PREFABS" for k, v in mods if has(f"site_{k}.js", "PREFABS")) + "];\n"
       + f"export const FIXTURES = {q('FIXTURES') or '[]'};\nexport const MARKERS = {q('MARKERS') or '[]'};\nexport const BARRIERS = {q('BARRIERS') or '{}'};\n")
QUESTS_EMPTY = """// CONTENT: quest blocks (the quests stage writes them). WALLS: extra STRUCTURES entries [x, () => crossWall(...)] for gates.
import { SITES, siteY, ground, site } from "./geo.js";
import { fixture, marker, barrier, crossGate, crossWall } from "./build.js";
export const FIXTURES = [];
export const MARKERS = [];
export const BARRIERS = {};
export const WALLS = [];
"""

# ── checks ──
def lint(keep_pt=False):
    if split_world(): aggregate()
    # the playthrough is the bench's (assembled from fragments, partial until the last step): hidden from the stage checks, except
    # where its lines are wanted (keep_pt: walk/stand targets of the step gates)
    hold = os.path.exists(f"{S}/{PT}") and not keep_pt
    if hold: os.rename(f"{S}/{PT}", f"{S}/{PT}.hold")
    # auto-repair of NPC and camp spots and of gates players walk around (autofix.mjs -> fixes.js); the playthrough's spots are
    # snap_spots()' job (fragments)
    if os.environ.get("AUTOFIX", "1") == "1":
        _, fx = sh(f"node tools/worldkit/autofix.mjs addon/{ID}_bp --only npc,walls,supports,pools 2>&1", 300)
        for l in fx.split("\n"):
            if l.startswith("FIXED"): log(event="autofix", fix=l[6:300])
    try: _, o = sh(f"WORLDKIT_MAX_PROBLEMS=2000 node tools/worldkit/lint.mjs addon/{ID}_bp 2>&1", 180)
    finally:
        if hold: os.rename(f"{S}/{PT}.hold", f"{S}/{PT}")
    if "failure(s)" not in o and "no failures" not in o and "PASS" not in o and "FAIL" not in o: return ["lint crashed: " + short(o, 800)], o
    return [l for l in o.split("\n") if l.startswith("FAIL") and not any(re.search(a, l) for a in ALLOW)], o
def plan_lines(fails, pats):
    return [l for l in fails if l.startswith("FAIL plan") and any(re.search(p, l) for p in pats)]
BASE = set()
norm = lambda l: re.sub(r"\d+", "#", l)
def other_lines(fails):
    return [l for l in fails if not l.startswith("FAIL plan") and not l.startswith("FAIL sheet") and norm(l) not in BASE]
def gate_map():
    # the template's sample story/structures name the template's sites: lint needs content that fits the new map.
    # Not when a finished world is being fixed after the review (REVIEW_NOTES): the skeleton would wipe its structures and story
    if not NOTES: skeleton()
    _, o = sh(f"node tools/worldkit/geocheck.mjs addon/{ID}_bp 2>&1", 180)
    e = [] if "no problems" in o else ["geocheck: " + short("\n".join(l for l in o.split("\n") if not l.startswith("ok")), 1500)]
    f, _ = lint()
    # story.js / structures.js are the bench's skeletons at this stage: their lines are not the map agent's to fix (it may not
    # edit them; 2026-12-07 terem r6: the skeleton NPC stood inside the camp's log, the map stage failed 3 times)
    # the lake of an underwater place is map.js's (2026-12-08 sadko rerun: the map gate passed, the palace site failed twice on
    # "map.js has water only 3 deep" - a line its agent may not fix)
    return e + plan_lines(f, [r"^FAIL plan land", r"^FAIL plan site \w+: (map\.js|map)", UNDERWATER_MAP]) + [l for l in other_lines(f) if not re.match(r"FAIL (story|structures|mechanics)\.js", l)]
UNDERWATER_MAP = r"^FAIL plan site \w+ \(underwater\): the plan puts it under water"
STRUCT_PATS = [r"plan site \w+: nothing is built", r"\(M2\): no lever", r"\(M7\): \d+ of", r"\(M8\): \d+ target", r"\(M8\): target", r"plan twist: no barrier", r"plan twist: its barriers",
               r"plan finale: the change", r"plan finale: its barriers", r"plan side \w+: n |plan side \w+: \d+ of"]
def gate_structures():
    f, _ = lint(); return plan_lines(f, STRUCT_PATS) + [l for l in other_lines(f) if not re.search(r"setFlag|HANDLERS|nothing starts", l)]
# what a site agent does not own: quest blocks, steps, story, mechanics, other places (their lines are in BASE)
NOT_SITE = r"plan (step|twist|finale|side|npc|fight|riddle|steps|land)|fixture |marker |barrier |setFlag|HANDLERS|nothing starts|estimated playing time|^FAIL (story|mechanics)\.js|^FAIL sheet"
def gate_site(sid):
    if not os.path.exists(f"{S}/{SC}/site_{sid}.js"): return [f"write {SC}/site_{sid}.js (export function build())"]
    if not re.search(r"export\s+function\s+build\b|export\s+const\s+build\b|\bas\s+build\b", rd(f"{SC}/site_{sid}.js")): return [f"{SC}/site_{sid}.js: no `export function build()`"]
    f, _ = lint(); x = str(PLAN["sites"][sid]["x"])
    other = lambda l: (m := re.search(r"structure at x=(-?\d+)", l)) and m.group(1) != x  # another place's build function
    return [l for l in f if (re.match(rf"FAIL plan site {sid}\b", l) and not re.match(UNDERWATER_MAP, l)) or (norm(l) not in BASE and not re.search(NOT_SITE, l) and not l.startswith("FAIL plan site ") and not other(l))]
def own_structures(f2, i=None):
    """Of the structures gate's lines, those the structures stage must fix: about structures.js or a plan line it owns, and not
    about a step that is not built yet (a later step's module, flag or fixture group is not its fault)."""
    f2 = [l for l in f2 if "structures.js" in l or (l.startswith("FAIL plan") and any(re.search(p, l) for p in STRUCT_PATS))]
    return [l for l in f2 if i is None or not_later(l, i)]
def handoff_broke(lint_before, i=None):
    """After a handoff to the structures agent: what it must fix itself - its own stage's check, and every lint line that
    was not there before the handoff (a block over an NPC, an arena hole...), except lines about steps not built yet."""
    f2 = own_structures(gate_structures(), i)
    # not regressions it can fix: flags and handlers later stages write, step texts, plan lines of other stages
    # (2026-12-07 sadko r2: the story stage's three handoffs were spent on "nothing calls setFlag" and "text never says
    # 'кнопку'" - lines that are new only because the structures agent added barriers and buttons the plan asks for)
    NOT_ITS = r"nothing calls setFlag|has no HANDLERS|nothing starts|never says|formatted differently|pressing does nothing|estimated playing time"
    return f2 + [l for l in lint()[0] if norm(l) not in lint_before and (i is None or not_later(l, i)) and l not in f2
                 and not re.search(NOT_ITS, l) and not (l.startswith("FAIL plan") and not any(re.search(p, l) for p in STRUCT_PATS))]
def plan_flags():
    """The flags whose code the step stages write: every plan step's flag, the twist's and the finale's."""
    fl = {st_["flag"] for st_ in STEPS}
    fl.add((PLAN.get("twist") or {}).get("flag")); fl.add(((PLAN.get("finale") or {}).get("change") or {}).get("flag"))
    return {f for f in fl if f}
def orphan_flag(l):
    """A "nothing calls setFlag" line about a flag no plan step owns: the story stage made it up, no step stage writes its
    code (2026-12-08 khavro: story made the side quest golden_ears a flag step "ear_den"; step 0 failed on it)."""
    m = re.search(r'nothing calls setFlag\("([\w-]+)"\)', l)
    return bool(m) and m.group(1) not in plan_flags()
STORY_PATS = [r"plan npc", r"no story step|no talk step|no fight step|says mechanic", r"plan steps:", r"plan fight", r"plan riddle", r"SIDE has no", r"nobody has a bow"]
def gate_story():
    # a manual fight is started by the code of its step (steps stage, mechanics.js wiring): not the story stage's job
    # (2026-12-06 terem r1: 3 story attempts failed on "nothing starts it (startFight...)" and the run stopped)
    f, _ = lint(); return [l for l in plan_lines(f, STORY_PATS) if not re.search(r"nothing starts it|startFight", l)] + [l + (" [builder: this flag is no plan step's - no later stage writes code for it. Use the plan's own flags, or a side quest type the engine finishes by itself (collect with markers from structures.js, kill, or fight), not type \"flag\" with a made-up flag]" if orphan_flag(l) else "")
                                                                     for l in other_lines(f) if orphan_flag(l) or not re.search(r"nothing calls setFlag|has no HANDLERS|nothing starts", l)]

# ── story step keys: which story step each plan step became ──
def story_steps():
    js = "addon/%s_bp/scripts" % ID
    tmp = f"{R}/stages/.probe"; shutil.rmtree(tmp, ignore_errors=True); shutil.copytree(f"{S}/{js}", tmp)
    open(tmp + "/package.json", "w").write('{"type":"module"}')
    # story.js imports geo.js (pure); main/campaign are not imported by story.js
    _, o = sh(f"cd {tmp} && node --input-type=module -e 'import(\"{tmp}/story.js\").then(m=>console.log(\"JSON\"+JSON.stringify(m.CHAPTERS.map(c=>c.steps.map(s=>({{type:s.type,flag:s.flag,fight:s.fight,npc:s.npc,choices:(s.choices||[]).map(c=>c.flag||null)}}))))))' 2>&1", 30)
    shutil.rmtree(tmp, ignore_errors=True)
    if "JSON" not in o: return None
    flat = []
    for ci, ch in enumerate(json.loads(o[o.index("JSON") + 4:].strip().split("\n")[0])):
        for si, s in enumerate(ch): flat.append((f"{ci}.{si}", s))
    return flat
def after_range(i, flat):
    """Where the story may be after plan step i's fragment: from the story step right after step i's own, up to the story step of
    plan step i+1 (talk steps between them may be done by either fragment), or "done". One key when the two are the same."""
    k = key_of(STEPS[i], flat)
    if k is None: return "?"
    lo = "done" if k + 1 >= len(flat) else flat[k + 1][0]
    if i + 1 < len(STEPS):
        kn = key_of(STEPS[i + 1], flat)
        hi = flat[kn][0] if kn is not None and kn > k else lo
    else:
        hi = "done"
    return lo if lo == hi else f"{lo}..{hi}"
def key_of(ps, flat):
    for i, (k, s) in enumerate(flat):
        if ps["mechanic"] in ("M4", "M3") and s["type"] == "fight" and s.get("fight") == ps.get("details", {}).get("fight"): return i
        if s.get("flag") == ps["flag"] or ps["flag"] in (s.get("choices") or []): return i
    return None

# ── mechanics.js: wiring of the step modules (written by this script) ──
EXP = {}
# placeholder modules of the steps not written yet (stability plan, phase 3): with every step file there from the first server
# start, a step gate reloads the scripts (mc.sh reload, seconds) instead of restarting the server - reload cannot see new files
PLACEHOLDER = "// PLACEHOLDER of the staged bench"
def has_mod(sid):
    p = f"{S}/{SC}/step_{sid}.js"
    return os.path.exists(p) and not rd(p).startswith(PLACEHOLDER)
def placeholders():
    for s in STEPS:
        p = f"{S}/{SC}/step_{s['id']}.js"
        if not os.path.exists(p):
            wr(p, f"{PLACEHOLDER} (step {s['id']} is not built yet; its stage writes this file whole). Players can't finish it.\n"
                  "export const HANDLERS = {};\nexport const TICKS = [];\nexport function done() { return false; }\n")
def mechanics(stubs=False):
    mods = [s for s in STEPS if os.path.exists(f"{S}/{SC}/step_{s['id']}.js")]
    extra = {}
    if PLAN.get("twist", {}).get("flag"): extra.setdefault(PLAN["twist"]["afterStep"], []).append(PLAN["twist"]["flag"])
    fc = (PLAN.get("finale") or {}).get("change") or {}
    if fc.get("flag"): extra.setdefault(PLAN["finale"]["step"], []).append(fc["flag"])
    L = ["// WIRING (written by the bench's staged builder, not by an agent): every plan step has its own module scripts/step_<id>.js.",
         "// A module exports done() (true when the players have finished the step), HANDLERS for its fixture groups, TICKS, init(),",
         "// and flags: { <flag>: () => bool } for the twist / finale flags its step owns. This file sets the flags (lint reads setFlag here).",
         'import { setFlag, hasFlag } from "./campaign.js";']
    for s in mods: L.append(f'import * as m_{s["id"]} from "./step_{s["id"]}.js";')
    L += ["", "export const HANDLERS = {};", "export const TICKS = [];", ""]
    for s in mods:
        src = rd(f"{SC}/step_{s['id']}.js")
        groups = set(re.findall(r"HANDLERS\s*\.\s*(\w+)\s*=", src)) | set(re.findall(r"HANDLERS\s*\[\s*[\"'](\w+)[\"']\s*\]\s*=", src))
        # an object literal only: `export const HANDLERS = {};` must not reach the next "\n};" in the file (2026-12-09 wordless
        # morozko: it did, and mechanics.js wired HANDLERS.for / .if / .String / .sound from the module's code)
        lit = re.search(r"export\s+const\s+HANDLERS\s*=\s*\{(?!\s*\})([\s\S]*?)\n\};", src)
        if lit: groups |= set(re.findall(r"^  (\w+)\s*(?::|\([^)]*\)\s*\{)", lit.group(1), re.M)) - {"if", "for", "while", "switch", "catch", "return", "function"}
        # only what the module exports: lint fails a reference to a name a module does not export (2026-12-06 dry run: m_most.init)
        ex = lambda n: re.search(rf"export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+{n}\b|export\s*\{{[^}}]*\b{n}\b", src) is not None
        EXP[s["id"]] = {n for n in ("init", "TICKS", "done", "flags", "HANDLERS") if ex(n)}
        for g in sorted(groups): L.append(f"HANDLERS.{g} = (...a) => m_{s['id']}.HANDLERS.{g}(...a);")
        if "TICKS" in EXP[s["id"]]: L.append(f"TICKS.push(...(m_{s['id']}.TICKS ?? []));")
        # a placeholder's done() is not wired: lint must still see that nothing sets an unbuilt step's flag
        if "done" in EXP[s["id"]] and has_mod(s["id"]) and s["mechanic"] not in ("M4", "M6", "M18") and not (s["mechanic"] == "M3" and s.get("details", {}).get("fight")):
            L.append(f'TICKS.push(() => {{ if (!hasFlag("{s["flag"]}") && m_{s["id"]}.done?.()) setFlag("{s["flag"]}"); }});')
        for f in (extra.get(s["id"], []) if "flags" in EXP[s["id"]] else []):
            L.append(f'TICKS.push(() => {{ if (!hasFlag("{f}") && m_{s["id"]}.flags?.["{f}"]?.()) setFlag("{f}"); }});')
    # manual fights no step module owns (a side quest's guard): the wiring starts them when a player comes near
    # (2026-12-06 terem r1: hornet_guard of the honey side quest had no owner and nothing started it)
    owned = set()
    for st_ in STEPS:
        src = rd(f"{SC}/step_{st_['id']}.js") if has_mod(st_['id']) else ""
        owned |= set(re.findall(r'startFight\(\s*["\'](\w+)', src))
    built = {m["id"] for m in mods if has_mod(m["id"])}; ids = {x["id"] for x in STEPS}
    owner = lambda k, v: v.get("step") or next((x["id"] for x in STEPS if (x.get("details") or {}).get("guard") == k or (x.get("details") or {}).get("fight") == k), None)
    # a step's own guard fight waits for that step's module (it starts it); only fights no step owns (a side quest's guard) are wired here
    orphan = [k for k, v in PLAN.get("fights", {}).items() if v.get("trigger") == "manual" and k not in owned and not (owner(k, v) in ids and owner(k, v) not in built)]
    if orphan:
        L[3:3] = ['import { startFight, fightState } from "./combat.js";', 'import { FIGHTS } from "./story.js";', 'import { everyone } from "./util.js";']
        for k in orphan:
            L.append(f'TICKS.push(() => {{ const f = FIGHTS["{k}"]; if (f && fightState("{k}").s === "idle" && everyone().some((p) => Math.hypot(p.location.x - f.center[0], p.location.z - f.center[1]) <= f.radius)) startFight("{k}"); }});')
    # an underwater place (plan site "underwater": true): no air loss there - the wiring gives it, as in 03 "Underwater stage"
    # (2026-12-08 sadko split: the site gate failed on "nothing gives water_breathing", a line its agent may not fix: mechanics.js is ours)
    wet = [(k, v) for k, v in PLAN.get("sites", {}).items() if v.get("underwater")]
    if wet:
        L.insert(4, 'import { everyone as wf_everyone } from "./util.js";')
        for k, v in wet:
            L.append(f'TICKS.push(() => {{ for (const p of wf_everyone()) if (Math.hypot(p.location.x - {v["x"]}, p.location.z - {v["z"]}) <= {v.get("r", 10) + 3}) '
                     '{ try { p.addEffect("water_breathing", 60, { showParticles: false }); p.addEffect("night_vision", 260, { showParticles: false }); } catch {} } });'
                     f' // underwater site {k}')
    if stubs:  # fixture groups of steps not written yet: empty handlers, so selftest/lint judge only the steps built so far
        # (2026-12-06 terem r4: the step-0 server check failed on HANDLERS of steps 2-4). The last step and the final verify get none.
        st_src = rd(f"{SC}/structures.js")
        have = set(re.findall(r"^HANDLERS\.(\w+) =", "\n".join(L), re.M))
        for g in sorted(set(re.findall(r"fixture\(\s*[\"'`][\w-]+[\"'`]\s*,\s*[\"'`](\w+)[\"'`]", st_src)) - have):
            L.append(f"HANDLERS.{g} = () => {{}}; // stub: the step that owns group {g} is not built yet")
    tail = ["", "export function init() {"] + [f"  m_{s['id']}.init();" for s in mods if "init" in EXP[s["id"]]] + ["}", ""]
    wr(f"{SC}/mechanics.js", "\n".join(L + tail))
    if stubs:
        # groups the regex above cannot see: fixtures made by the agent's own helper, lever("id", "group", ...) (2026-12-08 khavro:
        # step 0's server check failed on selftest "HANDLERS.bridge_levers missing" - a group of step 3). lint evaluates FIXTURES.
        _, o = sh(f"WORLDKIT_MAX_PROBLEMS=2000 node tools/worldkit/lint.mjs addon/{ID}_bp 2>&1", 180)
        have = set(re.findall(r"^HANDLERS\.(\w+) =", "\n".join(L), re.M))
        more = sorted(set(re.findall(r'group "(\w+)" has no HANDLERS\.', o)) - have)
        if more:
            L += [f"HANDLERS.{g} = () => {{}}; // stub: the step that owns group {g} is not built yet" for g in more]
            wr(f"{SC}/mechanics.js", "\n".join(L + tail))

# ── the playthrough: header + each step's fragment + expects (owned by this script) ──
def playthrough(upto):
    flat = story_steps() or []
    L = ["#!/usr/bin/env bash", f". tools/worldkit/play.sh mc-{ID}-test {PFX}", "# written by the staged builder from tools/play/<nn>_<step>.sh fragments; expects are the builder's", "expect 0.0"]
    for i, s in enumerate(STEPS[:upto + 1]):
        frag = rd(f"tools/play/{i:02d}_{s['id']}.sh")
        k = key_of(s, flat)
        L.append(f"# ── step {s['id']} ({s['mechanic']}) ──"); L += [l for l in frag.split("\n") if l.strip() and not l.strip().startswith(("expect", "summary", ". tools", "#!"))]
        L.append(f"expect {after_range(i, flat)}")
    L.append("summary"); wr(PT, "\n".join(L) + "\n"); os.chmod(f"{S}/{PT}", 0o755)
def pt_where(l):
    """'FAIL playthrough line N: ...' names a line of the assembled playthrough, a file the step agent may not edit: say which
    fragment and which of its lines it is (2026-12-08 bremen: a step agent spent its 25 minutes editing the assembled file;
    its edits were undone and the gate failed on the same line)."""
    m = re.match(r"FAIL playthrough line (\d+):", l)
    if not m: return l
    pt = rd(PT).split("\n"); n = int(m.group(1)); text = pt[n - 1].strip() if 0 < n <= len(pt) else ""
    sid = next((mm.group(1) for x in reversed(pt[:n]) if (mm := re.match(r"# ── step (\w+)", x))), None)
    k = next((j for j, st_ in enumerate(STEPS) if st_["id"] == sid), None)
    if k is None: return l
    frag = f"tools/play/{k:02d}_{sid}.sh"
    fl = next((j + 1 for j, x in enumerate(rd(frag).split("\n")) if x.strip() == text), None)
    return l + T(f"  [это строка {fl or '?'} фрагмента {frag} (`{text[:80]}`); {PT} собирает стенд из фрагментов - правь фрагмент]",
                 f"  [this is line {fl or '?'} of the fragment {frag} (`{text[:80]}`); the bench assembles {PT} from the fragments - fix the fragment]")
def snap_spots(fails):
    """A walk/stand/tpto target players can't reach, with a reachable spot at most 2 blocks aside and 3 up or down: the bench
    moves the fragment's line to that spot itself (2026-12-08 bremen: `stand 32 -59 -12`, nearest 31 -61 -13 - the step agent
    spent two 12-minute attempts on it and the run stopped; khavro: `tpto 36 -60 -3`, nearest 33 -60 -6 is 3 aside: left to the agent).
    Returns how many lines it moved."""
    n = 0
    pt = rd(PT).split("\n")
    for l in fails:
        m = re.match(r"FAIL playthrough line (\d+): `(\w+) (-?\d+) (-?\d+) (-?\d+)` - no player can stand there.*the nearest spot players reach is (-?\d+) (-?\d+) (-?\d+)", l)
        # an arrow aimed 1 block off its target or pot (2026-12-09 koschei: pots at y -56, the fragment aimed at -57)
        a = m or re.match(r"FAIL playthrough line (\d+): `(arrow) (-?\d+) (-?\d+) (-?\d+)` - no target or pot there.*?; the nearest is \w+ at (-?\d+) (-?\d+) (-?\d+)", l)
        if not a: continue
        m = a
        x, y, z, nx, ny, nz = map(int, m.groups()[2:])
        if m.group(2) == "arrow" and (abs(nx - x) > 1 or abs(nz - z) > 1 or abs(ny - y) > 2): continue
        if abs(nx - x) > 2 or abs(nz - z) > 2 or abs(ny - y) > 3: continue
        ln = int(m.group(1)); text = pt[ln - 1].strip() if 0 < ln <= len(pt) else ""
        sid = next((mm.group(1) for xx in reversed(pt[:ln]) if (mm := re.match(r"# ── step (\w+)", xx))), None)
        k = next((j for j, st_ in enumerate(STEPS) if st_["id"] == sid), None)
        if k is None or not text: continue
        frag = f"tools/play/{k:02d}_{sid}.sh"; fl = rd(frag).split("\n")
        new = re.sub(rf"\b{m.group(2)} {x} {y} {z}\b", f"{m.group(2)} {nx} {ny} {nz}", text)
        hit = [j for j, xx in enumerate(fl) if xx.strip() == text]
        if not hit or new == text: continue
        for j in hit: fl[j] = fl[j].replace(text, new)
        wr(frag, "\n".join(fl)); n += 1
        log(event="snap", fragment=frag, was=text, now=new)
    return n
SERVER = {"built": None}
def server_play(upto):
    """Run the playthrough up to step `upto` on the test server: a new step file needs a restart (reload does not see new files)."""
    mechanics(stubs=upto < len(STEPS) - 1); playthrough(upto)
    # with the playthrough of the steps so far: every walk/stand target must be a spot players reach (2026-12-07 sadko: five `stand`
    # targets in the air or in blocks passed every step gate and failed the final verify, where no stage fixes anything)
    # Only the "FAIL playthrough line N:" lines of that lint: the rest of its playthrough checks are about a whole script
    # (`expect done` at the end...), which the steps so far are not (2026-12-08 khavro: step 0 failed on "no expect done").
    f, _ = lint(); bad = [l for l in other_lines(f) if not_later(l, upto)]
    f2, _ = lint(keep_pt=True)
    if snap_spots(f2): playthrough(upto); f2, _ = lint(keep_pt=True)
    bad += [pt_where(l) for l in f2 if re.match(r"FAIL playthrough line \d+:", l)]
    if bad: return bad
    h = sh(f"cat {SC}/map.js {SC}/structures.js | sha1sum")[1][:16]
    up = sh(f"docker ps --format '{{{{.Names}}}}' | grep -x mc-{ID}-test")[0] == 0
    sh("tools/worldkit/bot.sh stop", 60)
    placeholders(); mechanics(stubs=upto < len(STEPS) - 1)   # every step file exists from the first start on (reload)
    files = sorted(os.listdir(f"{S}/{SC}"))
    reloaded = False; since0 = datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
    if up and SERVER["built"] == h and SERVER.get("files") == files and os.environ.get("WF_RELOAD", "1") == "1":
        # the same buildings and the same script files: reload the scripts (seconds) instead of a restart (minutes)
        since = datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
        sh(f"tools/worldkit/mc.sh -c mc-{ID}-test reload", 120); time.sleep(8)
        _, rerr = sh(f"docker logs --since {since} mc-{ID}-test 2>&1 | grep -a -E '\\[Scripting\\].*(Error|error)|not found' | grep -v Profiler | tail -6")
        reloaded = not rerr.strip(); rc, o = 0, "ready, join port open. (scripts reloaded)"
        log(event="server reload", ok=reloaded, errors=short(rerr.strip(), 400) if rerr.strip() else None)
    if reloaded: pass
    elif up and SERVER["built"] == h: rc, o = sh(f"tools/worldkit/testserver.sh stop {ID} && timeout 900 tools/worldkit/testserver.sh start {ID}", 1000)
    else: sh(f"tools/worldkit/testserver.sh clean {ID}", 120); rc, o = sh(f"timeout 1200 tools/worldkit/testserver.sh start {ID} --fresh", 1300); SERVER["built"] = h
    SERVER["files"] = files
    if "still closed" in o:  # BDS sometimes never opens its join port after a re-create: the bench's problem, not the agent's - one fresh retry
        sh(f"tools/worldkit/testserver.sh clean {ID}", 120); time.sleep(10); rc, o = sh(f"timeout 1200 tools/worldkit/testserver.sh start {ID} --fresh", 1300); SERVER["built"] = h
    if "scripts do not load" in o or "open." not in o: return ["test server: " + short(o[-1500:], 1500)]
    # the same check as the final verify (verify.sh): script errors while the world is built (2026-12-07 terem wf#6: a structure
    # function threw at y -65 from step 0 on; every step gate passed and only the final verify failed, 60 minutes later)
    # only since this start or reload: an earlier attempt's script errors are not this one's
    _, errs = sh(f"docker logs --since {since0} mc-{ID}-test 2>&1 | grep -a -E '\\[Scripting\\].*(Error|error)|NOT placed' | grep -v Profiler | tail -10")
    if errs.strip(): return ["test server - script errors in its log (the final verify fails on them too): " + short(errs.strip(), 1500)]
    rc, o = sh(f"tools/worldkit/bot.sh start {PORT} 2>&1 | tail -1", 300)
    if "joined" not in o and "already" not in o: return ["bot did not join: " + o[-300:]]
    sh("tools/worldkit/mc.sh effect TestBot resistance 99999 255 true", 30)
    sh("timeout 120 tools/worldkit/dbg.sh reset", 150); time.sleep(15)
    rc, o = sh("timeout 300 tools/worldkit/dbg.sh selftest 2>&1", 330)
    if not re.search(r" passed, 0 failed", o): return ["selftest: " + short("\n".join(l for l in o.split("\n") if "FAIL" in l), 1500)]
    rc, o = sh(f"timeout 1500 bash {PT} 2>&1", 1600); open(f"{R}/stages/play-{upto:02d}-{datetime.now():%H%M%S}.txt", "w").write(o)
    s = re.findall(r"playthrough: (\d+) passed, (\d+) failed", o)
    if not s or s[-1][1] != "0":
        keep = [l for l in o.split("\n") if re.search(r"FAIL|Error|error|HINT", l)]
        return ["playthrough (up to step %s): " % STEPS[upto]["id"] + short("\n".join(dict.fromkeys(l[:260] for l in keep)) or o[-1500:], 2000)]
    return []
def not_later(l, i):
    """False for a lint line about a LATER step's flag / fixture group: not written yet, not this step's fault
    (2026-12-06 terem r3: step 0 failed 3 times on the flags of steps 3 and 4)."""
    later = set()
    for st_ in STEPS[i + 1:]:
        later.add(st_["flag"])
        if (PLAN.get("twist") or {}).get("afterStep") == st_["id"]: later.add(PLAN["twist"].get("flag"))
        if (PLAN.get("finale") or {}).get("step") == st_["id"]: later.add(((PLAN["finale"].get("change")) or {}).get("flag"))
    m = re.search(r'setFlag\("([\w-]+)"\)', l)
    if m and m.group(1) in later: return False
    if orphan_flag(l): return False  # the story stage's, checked at its gate
    # step texts are the texts stage's (it runs after the steps, with the whole lint as its gate); a step agent may not edit
    # story.js (2026-12-08 khavro: step 0 failed on "its text never says 'кнопку'" for a button its own code made usable)
    if re.search(r"never says|formatted differently", l): return False
    # a fixture group named after a plan step is that step's (2026-12-07 sadko: the riddle step's answer buttons had no handler; the
    # line was skipped until the last step, whose agent could only add an empty stub)
    g = re.search(r'group "(\w+)" has no HANDLERS\.', l)
    owner = next((k for k, st_ in enumerate(STEPS) if g and st_["id"] == g.group(1)), None)
    if owner is not None: return owner <= i
    if i < len(STEPS) - 1 and re.search(r"has no HANDLERS\.|nothing starts it", l): return False
    return True
def step_gate(i):
    s = STEPS[i]
    mechanics(stubs=i < len(STEPS) - 1); f, _ = lint()
    e = [l for l in plan_lines(f, [rf"plan step {s['id']}\b", rf"plan riddle"] if s["mechanic"] == "M6" else [rf"plan step {s['id']}\b"]) if not re.search(r"no story step|no talk step|no fight step", l)]
    e += [l for l in other_lines(f) if not_later(l, i)]
    if s["mechanic"] not in ("M4", "M6", "M18") and not has_mod(s['id']): e.append(f"write {SC}/step_{s['id']}.js (export done(), HANDLERS, TICKS)")
    if not os.path.exists(f"{S}/tools/play/{i:02d}_{s['id']}.sh"): e.append(f"write tools/play/{i:02d}_{s['id']}.sh (the bot's actions for this step)")
    pt = rd(f"tools/play/{i:02d}_{s['id']}.sh")
    if re.search(r"\bdbg\.sh\b[^;\n]*\s(flag|set|next|skip|win)\b|\bmc\.sh\b[^;\n]*\s(setblock|fill|give|clone)\b|send-command", pt): e.append("the fragment changes the game by hand (dbg flag/set/next/win, mc setblock/fill/give): play like a player")
    return e or server_play(i)

# ── one agent ──
WATCH_DIRS = [SC, "tools", "tools/worldkit", "tools/play", "docs/worldbuilding", "."]
def snapshot():
    out = {}
    for d in WATCH_DIRS:
        if os.path.isdir(f"{S}/{d}"):
            for f in os.listdir(f"{S}/{d}"):
                p = f"{d}/{f}" if d != "." else f
                if os.path.isfile(f"{S}/{p}"): out[p] = rd(p)
    return out
def session_digest(d, why):
    """What an agent that wrote no report did last: its last words and its last commands."""
    texts, cmds = [], []
    for f in sorted(os.listdir(d + "/session")):
        for l in open(f"{d}/session/{f}", errors="replace"):
            try: m = json.loads(l).get("message") or {}
            except ValueError: continue
            if m.get("role") != "assistant" or not isinstance(m.get("content"), list): continue
            for c in m["content"]:
                if c.get("type") == "text" and c.get("text", "").strip(): texts.append(" ".join(c["text"].split())[:200])
                elif c.get("type") == "toolCall":
                    a = c.get("arguments") or {}
                    a = a.get("command") or a.get("path") or a.get("file_path") or json.dumps(a, ensure_ascii=False)
                    cmds.append(re.sub(r"^cd \S+\s*(&&|;)\s*", "", " ".join(str(a).split()))[:120])
    if not texts and not cmds: return ""
    stop = {"time cap": T("остановлен по времени", "stopped by the time cap"), "context cap": T("остановлен: кончился контекст", "stopped: out of context")}.get(why, T("без отчёта", "no report"))
    return (f"[{stop}; " + T("отчёт собран из сессии", "report taken from the session") + "] " + (" | ".join(texts[-3:]) if texts else "") +
            (T("\nпоследние команды: ", "\nlast commands: ") + " ; ".join(cmds[-6:]) if cmds else ""))

def agent(name, n, text, allowed, minutes):
    d = f"{R}/stages/{name}-{n}"; os.makedirs(d + "/session", exist_ok=True); wr(d + "/prompt.txt", text)
    before = snapshot(); t0 = time.time(); why = "finished"; peak = 0
    env = {**os.environ, "GUARD_ROOT": S, "GUARD_ID": ID, "GUARD_PFX": PFX, "GUARD_LOG": R + "/guard.jsonl", "GUARD_NO_ENGINE": "1",
           "WORLDKIT_MAX_PROBLEMS": "2000", "WF_KEEP_THINKING": os.environ.get("WF_KEEP_THINKING", "3")}  # the agent's own lint shows every line too, as the gates do (2026-12-07 sadko r4)
    cmd = [wfenv.PI, "--model", wfenv.pi_model(MODEL), "--thinking", wfenv.THINKING_BUILDER, "-p", "--session-dir", d + "/session", "-e", f"{P}/guard.ts", "--no-context-files", text]
    try: p = subprocess.Popen(cmd, cwd=S, stdin=subprocess.DEVNULL, stdout=open(d + "/report.md", "w"), stderr=open(d + "/stderr.txt", "a"), start_new_session=True, env=env)
    except OSError as e:  # e.g. a prompt over the kernel's 128 KB argument limit: this attempt is lost, not the build
        log(stage=name, attempt=n, event="agent end", why=f"could not start: {e.strerror}", minutes=0, peak_ctx=0, calls=0, undone=[], prompt_bytes=len(text.encode()))
        return "error"
    CUR.append(p)
    while p.poll() is None:
        time.sleep(5)
        for f in os.listdir(d + "/session"):
            for l in open(f"{d}/session/{f}", errors="replace"):
                try: u = (json.loads(l).get("message") or {}).get("usage") or {}
                except ValueError: continue
                peak = max(peak, (u.get("input") or 0) + (u.get("cacheRead") or 0) + (u.get("output") or 0))
        if time.time() - t0 > minutes * 60: why = "time cap"
        elif peak > MAX_CTX: why = "context cap"
        if why != "finished": killgroup(p); break
    CUR.remove(p)
    undone = []; after = snapshot()
    for f in set(before) | set(after):
        if before.get(f) == after.get(f) or any(re.fullmatch(a, f) for a in allowed): continue
        undone.append(f)
        if f in before: wr(f, before[f])
        else: os.remove(f"{S}/{f}")
    calls = sum(open(f"{d}/session/{f}").read().count('"toolCall"') for f in os.listdir(d + "/session"))
    # an agent stopped by a cap writes no report, and the next attempt learns nothing of what it tried (2026-12-08 bremen: two
    # step attempts of 25 minutes each, both reports empty, the third tried the same y values again)
    if why != "finished" or not rd(f"{d}/report.md").strip(): wr(f"{d}/report.md", rd(f"{d}/report.md") + session_digest(d, why))
    log(stage=name, attempt=n, event="agent end", why=why, minutes=round((time.time() - t0) / 60, 1), peak_ctx=peak, calls=calls, undone=undone)
    return why

# ── prompts: the plan part a stage needs + the guide sections it needs ──
RULES = f"""Ты делаешь ОДИН этап сюжетного мира Minecraft Bedrock (движок worldkit) в каталоге {S}; мир id `{ID}`, префикс `{PFX}`. Другие этапы делают другие агенты по одному ПЛАНУ сценариста (это контракт: id, координаты, флаги, ответы бери как в плане, сам план не меняй).
Пиши только файлы своего этапа (другие изменения будут отменены). Не запускай серверы, docker и git; можно запускать node tools/worldkit/lint.mjs addon/{ID}_bp и node tools/worldkit/lookup.mjs (справка), а рельеф вокруг места показывает node tools/worldkit/terrain.mjs addon/{ID}_bp <site> (карта высот; свои пробные скрипты для этого не пиши). Куда игроки могут пройти (арена, барьер, проход) — тоже не считай своим скриптом: строка FAIL называет клетку и блок. Если всё же пишешь пробный обход клеток — ограничь его радиусом и останавливайся на первой клетке снаружи: обход без границы по открытой местности не кончается (у каждой команды предел 4 ГБ памяти и 10 минут). Чтение исходников движка и проверок заблокировано: функции, которые можно импортировать, — в tools/worldkit/API.md (grep по нему). Причину FAIL ищи в его строке и в мире (dbg.sh step / mobs / fight / col), а не в исходниках проверок (lint.mjs, content-check.mjs): каждое сообщение FAIL уже говорит, что не так и как исправить.
Проверку этапа сделает скрипт стенда после тебя (lint и сверка с планом; для шагов — прохождение ботом на сервере); этап готов только когда она пройдёт. Тексты для игроков — по-русски, для детей. Закончи отчётом до 10 строк."""
def sub(keys): return {k: PLAN.get(k) for k in keys if k in PLAN}
def prompt(stage, i=None):
    if stage == "map":
        return f"""{RULES}

ЭТАП: карта. Перепиши {SC}/map.js целиком (сейчас там образец шаблона): ОДНА земля (LANDS из одного элемента, без ворот), SITES ровно с id, x, z, r (и base, если есть) из плана, вода из плана (RIVERS или water земли), дорога вдоль z≈0 от x0+2 до x1-2 и ответвления к местам (ROUTES), STAIRS для мест с base, WALK_CHECKS = [] если не нужно. Стиль земли из плана. Перед концом запусти node tools/worldkit/geocheck.mjs addon/{ID}_bp: этап принимается только без FAIL в нём (чаще всего - ступеньки выше 1 блока на дороге: выровняй высоты холмов у дороги или подними/опусти места).

ПЛАН (нужная часть):
{J(sub(["world", "sites", "water"]))}

СПРАВКА (04-terrain.md):
{section("04-terrain.md", "## The layout", "## structures.js")}

ФУНКЦИИ (API.md):
{api("map.js", "geo.js", "noise.js")}

СЕЙЧАС map.js (образец, замени):
{src(SC + "/map.js")}"""
    if stage == "site":
        sid = i; st_ = PLAN["sites"][sid]
        here = lambda o: isinstance(o, dict) and (o.get("site") == sid or (o.get("details") or {}).get("site") == sid)
        steps = [x for x in STEPS if here(x)]; fights = {k: v for k, v in PLAN.get("fights", {}).items() if here(v)}
        extra = {k: PLAN[k] for k in ("twist", "finale", "side") if k in PLAN and sid in json.dumps(PLAN[k], ensure_ascii=False)}
        others = {k: {c: v.get(c) for c in ("x", "z", "r")} for k, v in PLAN["sites"].items() if k != sid}
        return f"""{RULES}

ЭТАП: постройки одного места — «{sid}». Напиши {SC}/site_{sid}.js:
  import {{ ... }} from "./build.js";  import {{ SITES, siteY, ground, site }} from "./geo.js";
  export function build() {{ ... }}   — все блоки этого места (box, at, ring, cottage, ...), от siteY("{sid}"), в круге места (r = {st_.get("r")}) и рядом с ним;
  export const PREFABS = [prefab(...)] — только если в плане build — имя готового здания;
  export const ИМЯ = {{...}} — данные для кода шагов, если они нужны (например, координаты ступеней); шаги импортируют их из ./site_{sid}.js.
Место выглядит так, как написано в "what" и "build" (свои блоки из world.palette, не как другие места). Под то, что нужно шагам этого места, подготовь основу: полный блок под кнопкой/рычагом, столб под мишенью, воду под ступенями, проём под дверь, кольцо арены.
Мир читается без слов (docs/worldbuilding/08-players.md «The world tells it without words»): у места ориентир, видный с дороги (что-то высокое и светящееся: фонарный столб, костёр, башня, большое дерево); путь к месту шага освещён, тёмный вход — знак опасности; один блок — одно значение во всём мире (золото — награда/цель, треснувший камень — можно сломать).
НЕ ставь здесь кнопки, рычаги, плиты, мишени, находки и двери/ворота с флагами — их ставит следующий этап (quests.js) по точкам плана. Если в этом месте дверь или ворота, которые игроки не должны обойти: построй ring с проёмом или crossWall(x, z0, z1) поперёк всей земли (ворота в проём поставит этап quests: crossGate с теми же x, z0, z1) — и напиши в отчёте, где проём.
Рельеф места: node tools/worldkit/terrain.mjs addon/{ID}_bp {sid} (один раз). Другие места не трогай (их строят другие агенты): {json.dumps(others, ensure_ascii=False)}
Проверка стенда: lint без новых FAIL и место построено (plan site {sid}).

ПЛАН МЕСТА:
{J({"site": {sid: st_}, "world": PLAN.get("world"), "steps here": steps, "fights here": fights, **extra})}

СПРАВКА: 04-terrain.md (structures.js):
{section("04-terrain.md", "## structures.js", "## Do it land by land")}

ФУНКЦИИ (API.md):
{api("build.js", "geo.js")}"""
    if stage == "quests":
        return f"""{RULES}

ЭТАП: блоки заданий. Здания мест уже построены (файлы site_<id>.js ниже, не менять). Напиши {SC}/quests.js:
- FIXTURES: ключи M2 (рычаги/плиты в точках details.points), мишени M8 (minecraft:target в details.targets от линии стрельбы, над водой или на столбах — пешком не достать), другие блоки, которые нажимают игроки; у каждого fixture свой id и group (group = обработчик, его напишет агент шага).
- MARKERS: находки M7 (details.finds, один set на шаг) и находки побочного задания (side.finds, свой set) — в стороне от дороги, где сказано.
- BARRIERS: дверь, которую открывает загадка (closed, openFlag = флаг шага загадки); поворот (twist.change: блоки с openFlag = twist.flag, openBlock — во что они превращаются); финал (finale.change: openFlag = его flag, openBlock — твёрдые блоки нового здания, ~blocks блоков); арены боёв с arena.closes — одним вызовом arena(cx, cz, r, {{ gap, wall, h }}) из build.js: стена кольца сама встаёт по земле, барьер в проёме сам (ARENA.build() в STRUCTURES, ARENA.barrier в BARRIERS, в FIGHTS center = [cx, cz], arena.r = r); не собирай арену из ring + barrier вручную.
- WALLS: [[x, () => crossWall(x, z0, z1)]] — стены поперёк земли для ворот, которых нет в постройках мест; ворота в проём — crossGate(x, z0, z1, блок, {{ openFlag }}) в BARRIERS. Дверь или ворота в чистом поле игроки обходят: ставь их в проём кольца места, в проём crossWall, между стенами или на мост.
Координаты: точки плана {{site, dx, dz}} = SITES[site].x + dx, SITES[site].z + dz. Кнопка/рычаг стоит на ПОЛНОМ блоке (не забор, не стена, не плита-низ, не листва, не тропинка). structures.js пишет стенд из site_*.js и quests.js — его не меняй.

ПЛАН:
{J({k: PLAN[k] for k in PLAN if k not in ("coverage",)})}

СПРАВКА: 06-changing-blocks.md (барьеры):
{section("06-changing-blocks.md", "# 06")[:6000]}

ФУНКЦИИ (API.md):
{api("build.js", "geo.js", "gen.js")}

ПОСТРОЙКИ МЕСТ:
{chr(10).join("// " + f + chr(10) + site_card(f) for f in site_files())}

СЕЙЧАС quests.js:
{src(SC + "/quests.js")}"""
    if stage == "structures" and split_world():
        return f"""{RULES}

ЭТАП: исправление построек. Постройки мест — в {SC}/site_<id>.js (export function build(), PREFABS), блоки заданий — в {SC}/quests.js (FIXTURES, MARKERS, BARRIERS, WALLS). Меняй только эти файлы; structures.js пишет стенд из них. Исправляй то, что сказано ниже, не ломая остального: место по-прежнему выглядит как в плане, точки заданий — на местах плана.

ПЛАН:
{J({k: PLAN[k] for k in PLAN if k not in ("coverage",)})}

СПРАВКА: 06-changing-blocks.md (барьеры):
{section("06-changing-blocks.md", "# 06")[:6000]}

ФУНКЦИИ (API.md):
{api("build.js", "geo.js", "gen.js")}

ФАЙЛЫ:
{chr(10).join("// " + f + chr(10) + src(SC + "/" + f) for f in site_files() + ["quests.js"])}"""
    if stage == "structures":
        return f"""{RULES}

ЭТАП: постройки. Перепиши {SC}/structures.js целиком: каждое место плана выглядит так, как написано в его "what" и "build" (своя форма, свои блоки из world.palette; разные места — разные), лагерь camp. Блоки для механик — по плану:
Мир читается без слов (docs/worldbuilding/08-players.md «The world tells it without words»): у каждого места ориентир, видный с дороги (что-то высокое и светящееся: фонарный столб, костёр, башня, большое дерево); путь к месту шага освещён, тёмный вход — знак опасности; один блок — одно значение во всём мире (золото — награда/цель, треснувший камень — можно сломать).
- FIXTURES: ключи M2 (рычаги/плиты в точках details.points), мишени M8 (minecraft:target в details.targets от линии стрельбы, над водой или на столбах — пешком не достать), другие блоки, которые нажимают игроки; у каждого fixture свой id и group (group = обработчик, его напишет агент шага).
- MARKERS: находки M7 (details.finds, один set на шаг) и находки побочного задания (side.finds, свой set) — в стороне от дороги, где сказано.
- BARRIERS: дверь, которую открывает загадка (closed, openFlag = флаг шага загадки); поворот (twist.change: блоки с openFlag = twist.flag, openBlock — во что они превращаются); финал (finale.change: openFlag = его flag, openBlock — твёрдые блоки нового здания, ~blocks блоков); арены боёв с arena.closes — одним вызовом arena(cx, cz, r, {{ gap, wall, h }}) из build.js: стена кольца сама встаёт по земле, барьер в проёме сам (ARENA.build() в STRUCTURES, ARENA.barrier в BARRIERS, в FIGHTS center = [cx, cz], arena.r = r); не собирай арену из ring + barrier вручную.
Координаты: точки плана {{site, dx, dz}} = SITES[site].x + dx, SITES[site].z + dz. Кнопка/рычаг стоит на ПОЛНОМ блоке (не забор, не стена, не плита-низ, не листва, не тропинка).

ПЛАН:
{J(PLAN)}

СПРАВКА: 04-terrain.md (structures.js):
{section("04-terrain.md", "## structures.js", "## Do it land by land")}

06-changing-blocks.md (барьеры):
{section("06-changing-blocks.md", "# 06")[:6000]}

ФУНКЦИИ (API.md):
{api("build.js", "geo.js", "gen.js")}

map.js (готов, не менять):
{src(SC + "/map.js")}

СЕЙЧАС structures.js (образец, замени):
{src(SC + "/structures.js")}"""
    if stage == "story":
        return f"""{RULES}

ЭТАП: сюжет (данные). Перепиши {SC}/story.js целиком: WORLD (название из плана, вступление, победа = finale.victory), JOURNAL, KIT (кожаная броня + план kit: лук с ["infinity",1] и стрела, если есть мишени), REWARDS (план rewards; броня лучше кожаной в награде), NPCS (id, имя и место из плана: pos: site(site, dx, dz)), CAMPS (лагерь camp), FIGHTS (все бои плана с теми же id: монстры, имена, волны, center = место боя, spawns, arena по плану; бой-охрана — trigger "manual", его запустит код шага), CHAPTERS (одна глава land 0; twist = twist.what; шаги ровно в порядке плана: сначала talk с тем, кто даёт первое задание, затем для каждого шага плана: M6 → talk с choices (верный ответ — ровно answer, с flag = флаг шага; неверные — wrong: "подсказка"), M4 → {{type: "fight", fight}}, остальные → {{type: "flag", flag, mechanic: "M<n>", at: [x, z] места}}), SIDE (побочка плана с тем же id, set = set находок из structures.js), TALK (реплики по плану: characters, greets; ключи "0.<n>", "0.*", "*", done).
Текст каждого шага: что делать и где (с ориентиром, север = -z, юг = +z, восток = +x). Ответ загадки нигде в текстах не печатай.

ПЛАН:
{J(PLAN)}

СПРАВКА: 05-story-data.md:
{section("05-story-data.md", "## Exports", "## What the engine")}

07-fights.md (данные боя):
{section("07-fights.md", "## Fight data", "## Boss moves")}

ФУНКЦИИ: {api("geo.js")[:1500]}

{"quests.js" if split_world() else "structures.js"} (готов, не менять; id наборов MARKERS, барьеров и fixtures бери отсюда):
{src(SC + "/quests.js") if split_world() else src(SC + "/structures.js")}

СЕЙЧАС story.js (образец, замени):
{src(SC + "/story.js")}"""
    if stage == "step":
        s = STEPS[i]; flat = story_steps() or []; k = key_of(s, flat)
        prev = "0.0" if i == 0 else None
        if i > 0:
            prev = after_range(i - 1, flat)
        after = after_range(i, flat)
        need_mod = s["mechanic"] not in ("M4", "M6", "M18")
        extra = [f for f, owner in ((PLAN.get("twist", {}).get("flag"), PLAN.get("twist", {}).get("afterStep")), (((PLAN.get("finale") or {}).get("change") or {}).get("flag"), (PLAN.get("finale") or {}).get("step"))) if f and owner == s["id"]]
        fights = {k2: v for k2, v in PLAN.get("fights", {}).items() if v.get("step") == s["id"] or k2 == s.get("details", {}).get("fight") or k2 == s.get("details", {}).get("guard")}
        rec = section("03-mechanics.md", f"### {s['mechanic']} ", "\n### M")
        return f"""{RULES}

ЭТАП: шаг «{s['short']}» ({s['id']}, {s['mechanic']}) — номер {i + 1} из {len(STEPS)}. В story.js это шаг {flat[k][0] if k is not None else '?'}.
{"1. Напиши модуль " + SC + "/step_" + s["id"] + '.js: export function done() — true, когда игроки сделали шаг (по их действиям: нажатия, где стоят, попадания, найденные метки state().got); export const HANDLERS = {} — обработчики групп fixtures этого шага (группы из structures.js; имя группы уникально); export const TICKS = [] — функции раз в секунду; export function init() (по желанию). Пока шаг не активен (step()?.flag !== "' + s["flag"] + '"), ничего не засчитывай. Прогресс — setFlagProgress("' + s["flag"] + '", "1/3"), звук и частицы на каждый успех. Соло: если игрок один (everyone().length === 1), шаг проходим одним. Флаг шага ставит mechanics.js (его пишет стенд) по твоему done() — сам setFlag для флага шага не вызывай.' if need_mod else "1. Кода механики этому шагу не нужно (" + ("talk с choices в story.js" if s["mechanic"] in ("M6", "M18") else "бой — движок") + "); " + ("модуль " + SC + "/step_" + s["id"] + ".js нужен только для: " + ", ".join(extra) if extra else "модуль не пиши") + "."}
{("   Этот шаг владеет флагами " + ", ".join(extra) + ": export const flags = { " + ", ".join(f'{f}: () => <условие>' for f in extra) + " } — mechanics.js поставит флаг, когда условие станет true (например, когда шаг " + s["id"] + ' сделан: hasFlag("' + s["flag"] + '") или бой выигран).') if extra else ""}
{("   Бой-охрана " + ", ".join(fights) + ': запусти startFight("<id>") (combat.js) один раз, когда игрок подходит к охраняемому месту, пока шаг активен (запомни в mem()).') if any(v.get("trigger") == "manual" for v in fights.values()) else ""}
2. Напиши tools/play/{i:02d}_{s['id']}.sh — действия бота за этот шаг (команды play.sh: site, walk, tpto, stand, press, talk, answer, arrow, winfight, sleep; второй бот для кооператива: tools/worldkit/bot.sh start {PORT} Bot2 и [bot] в командах). Перед твоим фрагментом сюжет на шаге {prev}, после него должен быть на {after} («a..b» — любой шаг от a до b включительно: talk-шаги между шагами плана может сделать любой из двух фрагментов; talk уже пройденного шага ничего не ломает). Без expect и summary (их добавит стенд). Играй как игрок: без dbg.sh flag/set/next/win и mc.sh setblock/fill/give; arrow — только с 8+ блоков от мишени.
Проверка стенда: lint, сверка с планом, затем сервер: прохождение всех шагов до этого включительно.

ШАГ ПЛАНА:
{J(s)}
{("БОИ ШАГА:" + chr(10) + J(fights)) if fights else ""}
{("ЗАГАДКИ:" + chr(10) + J(PLAN.get("riddles"))) if s["mechanic"] == "M6" else ""}

РЕЦЕПТ {s['mechanic']} (03-mechanics.md):
{rec}

ХУКИ (03):
{section("03-mechanics.md", "## The hooks every mechanic uses", chr(10) + "## Recipes")}

ФУНКЦИИ (API.md): {api("campaign.js", "util.js", "combat.js")}

play.sh (команды бота):
{rd("tools/worldkit/play.sh").split("C=${1")[0]}

{"quests.js (не менять; постройки мест — site_<id>.js, их данные можно импортировать)" if split_world() else "structures.js (не менять)"}:
{src(SC + "/quests.js") if split_world() else src(SC + "/structures.js")}

story.js (не менять):
{src(SC + "/story.js")}

Готовые фрагменты прохождения прошлых шагов: {", ".join(sorted(os.listdir(S + "/tools/play"))) if os.path.isdir(S + "/tools/play") else "нет"}"""
    if stage == "fights":
        return f"""{RULES}

ЭТАП: бои. Доведи FIGHTS в {SC}/story.js (меняй только FIGHTS и то, что нужно для них): цели боёв из плана (goal), откуда идут монстры (spawnFrom → spawns в 10–28 блоках от центра, с двух сторон, если так в плане), волны «учат, потом проверяют», имена монстров по сюжету, боссы с фазами и сообщениями (07), арены (arena.barrier из structures.js, entry, r), after — сообщение после победы. Монстры только из списка для детей.

ПЛАН (бои):
{J(PLAN.get("fights"))}

СПРАВКА 07-fights.md:
{section("07-fights.md", "# 07", "## Testing a fight")}

structures.js (барьеры арен):
{chr(10).join(l for l in src(SC + ("/quests.js" if split_world() else "/structures.js")).split(chr(10)) if "barrier" in l.lower())}

СЕЙЧАС story.js:
{src(SC + "/story.js")}"""
    if stage == "texts":
        return f"""{RULES}

ЭТАП: тексты и персонажи. В {SC}/story.js перепиши ТОЛЬКО тексты (строки по-русски: WORLD.intro/victory, short и text шагов, after, TALK, имена NPC можно уточнить, SIDE title/text/found) — единым голосом мира (world.tone) и характерами персонажей из плана. Каждый персонаж говорит по-своему; задания — что делать и где (с ориентиром), до 4 коротких абзацев. Ответ загадки нигде не печатай. Структуру (id, флаги, шаги, координаты, бои, награды) НЕ меняй: стенд сверит всё, кроме текстов.

ПЛАН (мир и персонажи):
{J(sub(["world", "npcs", "steps", "twist", "side", "finale", "riddles"]))}

СПРАВКА (05, диалоги):
{section("05-story-data.md", "## Dialogue", "## What the engine")}

СЕЙЧАС story.js:
{src(SC + "/story.js")}"""
    raise ValueError(stage)

# WF_PROMPT_LANG=en: the same prompts in English (texts for players stay Russian)
RULES_EN = f"""You build ONE stage of a Minecraft Bedrock story world (worldkit engine) in the folder {S}; world id `{ID}`, prefix `{PFX}`. Other agents build the other stages from one PLAN by the scriptwriter (it is a contract: take ids, coordinates, flags and answers as in the plan; do not change the plan itself).
Write only your stage's files (other changes are undone). Do not run servers, docker or git; you may run node tools/worldkit/lint.mjs addon/{ID}_bp and node tools/worldkit/lookup.mjs (reference), and node tools/worldkit/terrain.mjs addon/{ID}_bp <site> shows the terrain around a place (a height map; do not write your own probe scripts for this). Where players can walk (an arena, a barrier, a gap) - do not compute it with your own script either: the FAIL line names the cell and the block. If you still write a probe that walks over cells, bound it by a radius and stop at the first cell outside: a search with no bound over open ground never ends (each command is capped at 4 GB of memory and 10 minutes). Reading the sources of the engine and of the checks is blocked: the functions you can import are in tools/worldkit/API.md (grep it). Look for the cause of a FAIL in its line and in the world (dbg.sh step / mobs / fight / col), not in the checks' sources (lint.mjs, content-check.mjs): every FAIL message already says what is wrong and how to fix it.
The bench's script checks the stage after you (lint and the comparison with the plan; for steps, the bot plays through on a server); the stage is done only when that check passes. Texts for players (everything they read or hear): in Russian, for children. Code, comments and your report: in English. End with a report of up to 10 lines."""
def sub(keys): return {k: PLAN.get(k) for k in keys if k in PLAN}
def prompt_en(stage, i=None):
    if stage == "map":
        return f"""{RULES_EN}

STAGE: the map. Rewrite {SC}/map.js whole (it holds the template's sample now): ONE land (LANDS of one element, no gates), SITES with exactly the plan's id, x, z, r (and base, if any), the plan's water (RIVERS or the land's water), a road along z≈0 from x0+2 to x1-2 and branches to the places (ROUTES), STAIRS for places with a base, WALK_CHECKS = [] if not needed. The land's style from the plan. Before you end, run node tools/worldkit/geocheck.mjs addon/{ID}_bp: the stage is accepted only with no FAIL in it (most often - steps higher than 1 block on the road: level the hills by the road or raise/lower the places).

PLAN (the part you need):
{J(sub(["world", "sites", "water"]))}

REFERENCE (04-terrain.md):
{section("04-terrain.md", "## The layout", "## structures.js")}

FUNCTIONS (API.md):
{api("map.js", "geo.js", "noise.js")}

map.js NOW (a sample, replace it):
{src(SC + "/map.js")}"""
    if stage == "site":
        sid = i; st_ = PLAN["sites"][sid]
        here = lambda o: isinstance(o, dict) and (o.get("site") == sid or (o.get("details") or {}).get("site") == sid)
        steps = [x for x in STEPS if here(x)]; fights = {k: v for k, v in PLAN.get("fights", {}).items() if here(v)}
        extra = {k: PLAN[k] for k in ("twist", "finale", "side") if k in PLAN and sid in json.dumps(PLAN[k], ensure_ascii=False)}
        others = {k: {c: v.get(c) for c in ("x", "z", "r")} for k, v in PLAN["sites"].items() if k != sid}
        return f"""{RULES_EN}

STAGE: the buildings of one place — «{sid}». Write {SC}/site_{sid}.js:
  import {{ ... }} from "./build.js";  import {{ SITES, siteY, ground, site }} from "./geo.js";
  export function build() {{ ... }}   — every block of this place (box, at, ring, cottage, ...), from siteY("{sid}"), inside the place's circle (r = {st_.get("r")}) and next to it;
  export const PREFABS = [prefab(...)] — only if the plan's build is the name of a ready building;
  export const NAME = {{...}} — data for the steps' code, if they need it (e.g. the coordinates of stepping stones); steps import it from ./site_{sid}.js.
The place looks as its "what" and "build" say (its own blocks from world.palette, not like the other places). Prepare the base for what this place's steps need: a full block under a button/lever, a pillar under a target, water under stepping stones, an opening for a door, the ring of an arena.
The world reads without words (docs/worldbuilding/08-players.md "The world tells it without words"): the place has a landmark seen from the road (something tall and lit: a lantern post, a campfire, a tower, a big tree); the way to a step's spot is lit, a dark entrance means danger; one block means one thing in the whole world (gold = reward/goal, cracked stone = can be broken).
Do NOT put buttons, levers, plates, targets, finds or doors/gates with flags here — the next stage (quests.js) puts them at the plan's points. If this place has a door or gate players must not walk around: build a ring with an opening or a crossWall(x, z0, z1) across the whole land (the quests stage puts the gate into the opening: crossGate with the same x, z0, z1) — and say in the report where the opening is.
siteY() is the first air block (where players stand), not the ground block: a block at siteY() is 1 up.
The place's terrain: node tools/worldkit/terrain.mjs addon/{ID}_bp {sid} (once). Do not touch other places (other agents build them): {json.dumps(others, ensure_ascii=False)}
The bench's check: lint with no new FAIL and the place built (plan site {sid}).

THE PLACE IN THE PLAN:
{J({"site": {sid: st_}, "world": PLAN.get("world"), "steps here": steps, "fights here": fights, **extra})}

REFERENCE: 04-terrain.md (structures.js):
{section("04-terrain.md", "## structures.js", "## Do it land by land")}

FUNCTIONS (API.md):
{api("build.js", "geo.js")}"""
    if stage == "quests":
        return f"""{RULES_EN}

STAGE: the quest blocks. The places' buildings are built already (the site_<id>.js files below, do not change them). Write {SC}/quests.js:
- FIXTURES: the M2 keys (levers/plates at details.points), the M8 targets (minecraft:target at details.targets from the shooting line, over water or on pillars — out of reach on foot), other blocks players press; every fixture has its own id and group (group = the handler, the step's agent writes it).
- MARKERS: the M7 finds (details.finds, one set per step) and the side quest's finds (side.finds, a set of its own) — off the road, where the plan says.
- BARRIERS: the door the riddle opens (closed, openFlag = the riddle step's flag); the twist (twist.change: blocks with openFlag = twist.flag, openBlock — what they turn into); the finale (finale.change: openFlag = its flag, openBlock — the solid blocks of the new building, ~blocks blocks); fight arenas with arena.closes — one call arena(cx, cz, r, {{ gap, wall, h }}) from build.js: the ring wall follows the ground by itself and the barrier sits in its gap (ARENA.build() in STRUCTURES, ARENA.barrier in BARRIERS; in FIGHTS center = [cx, cz], arena.r = r); do not build an arena from ring + barrier by hand.
- WALLS: [[x, () => crossWall(x, z0, z1)]] — walls across the land for gates that are not in the places' buildings; the gate in the opening — crossGate(x, z0, z1, block, {{ openFlag }}) in BARRIERS. Players walk around a door or gate in the open field: put it in the opening of a place's ring, in the opening of a crossWall, between walls or on a bridge.
Coordinates: the plan's points {{site, dx, dz}} = SITES[site].x + dx, SITES[site].z + dz. A button/lever stands on a FULL block (not a fence, not a wall, not a bottom slab, not leaves, not a path). The bench writes structures.js from site_*.js and quests.js — do not change it.

PLAN:
{J({k: PLAN[k] for k in PLAN if k not in ("coverage",)})}

REFERENCE: 06-changing-blocks.md (barriers):
{section("06-changing-blocks.md", "# 06")[:6000]}

FUNCTIONS (API.md):
{api("build.js", "geo.js", "gen.js")}

THE PLACES' BUILDINGS:
{chr(10).join("// " + f + chr(10) + site_card(f) for f in site_files())}

quests.js NOW:
{src(SC + "/quests.js")}"""
    if stage == "structures" and split_world():
        return f"""{RULES_EN}

STAGE: fixing the buildings. The places' buildings are in {SC}/site_<id>.js (export function build(), PREFABS), the quest blocks in {SC}/quests.js (FIXTURES, MARKERS, BARRIERS, WALLS). Change only these files; the bench writes structures.js from them. Fix what is said below without breaking the rest: each place still looks as in the plan, the quest points stay at the plan's spots.

PLAN:
{J({k: PLAN[k] for k in PLAN if k not in ("coverage",)})}

REFERENCE: 06-changing-blocks.md (barriers):
{section("06-changing-blocks.md", "# 06")[:6000]}

FUNCTIONS (API.md):
{api("build.js", "geo.js", "gen.js")}

FILES:
{chr(10).join("// " + f + chr(10) + src(SC + "/" + f) for f in site_files() + ["quests.js"])}"""
    if stage == "structures":
        return f"""{RULES_EN}

STAGE: the buildings. Rewrite {SC}/structures.js whole: every place of the plan looks as its "what" and "build" say (its own shape, its own blocks from world.palette; different places look different), and the camp. The blocks for the mechanics follow the plan (siteY() is the first air block, where players stand: a block at siteY() is 1 up):
The world reads without words (docs/worldbuilding/08-players.md "The world tells it without words"): every place has a landmark seen from the road (something tall and lit: a lantern post, a campfire, a tower, a big tree); the way to a step's spot is lit, a dark entrance means danger; one block means one thing in the whole world (gold = reward/goal, cracked stone = can be broken).
- FIXTURES: the M2 keys (levers/plates at details.points), the M8 targets (minecraft:target at details.targets from the shooting line, over water or on pillars — out of reach on foot), other blocks players press; every fixture has its own id and group (group = the handler, the step's agent writes it).
- MARKERS: the M7 finds (details.finds, one set per step) and the side quest's finds (side.finds, a set of its own) — off the road, where the plan says.
- BARRIERS: the door the riddle opens (closed, openFlag = the riddle step's flag); the twist (twist.change: blocks with openFlag = twist.flag, openBlock — what they turn into); the finale (finale.change: openFlag = its flag, openBlock — the solid blocks of the new building, ~blocks blocks); fight arenas with arena.closes — one call arena(cx, cz, r, {{ gap, wall, h }}) from build.js: the ring wall follows the ground by itself and the barrier sits in its gap (ARENA.build() in STRUCTURES, ARENA.barrier in BARRIERS; in FIGHTS center = [cx, cz], arena.r = r); do not build an arena from ring + barrier by hand.
Coordinates: the plan's points {{site, dx, dz}} = SITES[site].x + dx, SITES[site].z + dz. A button/lever stands on a FULL block (not a fence, not a wall, not a bottom slab, not leaves, not a path).

PLAN:
{J(PLAN)}

REFERENCE: 04-terrain.md (structures.js):
{section("04-terrain.md", "## structures.js", "## Do it land by land")}

06-changing-blocks.md (barriers):
{section("06-changing-blocks.md", "# 06")[:6000]}

FUNCTIONS (API.md):
{api("build.js", "geo.js", "gen.js")}

map.js (done, do not change):
{src(SC + "/map.js")}

structures.js NOW (a sample, replace it):
{src(SC + "/structures.js")}"""
    if stage == "story":
        return f"""{RULES_EN}

STAGE: the story (data). Rewrite {SC}/story.js whole: WORLD (the plan's title, the intro, victory = finale.victory), JOURNAL, KIT (leather armour + the plan's kit: a bow with ["infinity",1] and an arrow if there are targets), REWARDS (the plan's rewards; armour better than leather as a reward), NPCS (id, name and place from the plan: pos: site(site, dx, dz)), CAMPS (the camp), FIGHTS (every fight of the plan with the same ids: monsters, names, waves, center = the fight's place, spawns, arena as planned; a guard fight is trigger "manual", the step's code starts it), CHAPTERS (one chapter, land 0; twist = twist.what; the steps exactly in the plan's order: first a talk with the one who gives the first task, then for each step of the plan: M6 → talk with choices (the right answer exactly answer, with flag = the step's flag; the wrong ones — wrong: "a hint"), M4 → {{type: "fight", fight}}, the rest → {{type: "flag", flag, mechanic: "M<n>", at: [x, z] of the place]}}), SIDE (the plan's side quest with the same id, set = the set of its finds in structures.js), TALK (lines from the plan: characters, greets; keys "0.<n>", "0.*", "*", done).
Every step's text (in Russian): what to do and where (with a landmark; north = -z, south = +z, east = +x). Never print the riddle's answer in the texts.

PLAN:
{J(PLAN)}

REFERENCE: 05-story-data.md:
{section("05-story-data.md", "## Exports", "## What the engine")}

07-fights.md (fight data):
{section("07-fights.md", "## Fight data", "## Boss moves")}

FUNCTIONS: {api("geo.js")[:1500]}

{"quests.js" if split_world() else "structures.js"} (done, do not change; take the ids of MARKERS sets, barriers and fixtures from here):
{src(SC + "/quests.js") if split_world() else src(SC + "/structures.js")}

story.js NOW (a sample, replace it):
{src(SC + "/story.js")}"""
    if stage == "step":
        s = STEPS[i]; flat = story_steps() or []; k = key_of(s, flat)
        prev = "0.0" if i == 0 else None
        if i > 0:
            prev = after_range(i - 1, flat)
        after = after_range(i, flat)
        need_mod = s["mechanic"] not in ("M4", "M6", "M18")
        extra = [f for f, owner in ((PLAN.get("twist", {}).get("flag"), PLAN.get("twist", {}).get("afterStep")), (((PLAN.get("finale") or {}).get("change") or {}).get("flag"), (PLAN.get("finale") or {}).get("step"))) if f and owner == s["id"]]
        fights = {k2: v for k2, v in PLAN.get("fights", {}).items() if v.get("step") == s["id"] or k2 == s.get("details", {}).get("fight") or k2 == s.get("details", {}).get("guard")}
        rec = section("03-mechanics.md", f"### {s['mechanic']} ", "\n### M")
        return f"""{RULES_EN}

STAGE: the step «{s['short']}» ({s['id']}, {s['mechanic']}) — number {i + 1} of {len(STEPS)}. In story.js it is step {flat[k][0] if k is not None else '?'}.
{"1. Write the module " + SC + "/step_" + s["id"] + '.js: export function done() — true when the players have done the step (by their actions: presses, where they stand, hits, found markers state().got); export const HANDLERS = {} — the handlers of the fixture groups of this step (groups from structures.js; a group name is unique); export const TICKS = [] — functions run once a second; export function init() (optional). While the step is not active (step()?.flag !== "' + s["flag"] + '"), count nothing. Progress — setFlagProgress("' + s["flag"] + '", "1/3"), a sound and particles on every success. Solo: if there is one player (everyone().length === 1), one player can do the step. mechanics.js (the bench writes it) sets the flag of the step from your done() — do not call setFlag for that flag yourself.' if need_mod else "1. This step needs no mechanic code (" + ("a talk with choices in story.js" if s["mechanic"] in ("M6", "M18") else "a fight — the engine runs it") + "); " + ("the module " + SC + "/step_" + s["id"] + ".js is needed only for: " + ", ".join(extra) if extra else "do not write a module") + "."}
{("   This step owns the flags " + ", ".join(extra) + ": export const flags = { " + ", ".join(f'{f}: () => <condition>' for f in extra) + " } — mechanics.js sets a flag when its condition becomes true (e.g. when step " + s["id"] + ' is done: hasFlag("' + s["flag"] + '") or the fight is won).') if extra else ""}
{("   The guard fight " + ", ".join(fights) + ': start it with startFight("<id>") (combat.js) once, when a player comes near the guarded place while the step is active (remember it in mem()).') if any(v.get("trigger") == "manual" for v in fights.values()) else ""}
2. Write tools/play/{i:02d}_{s['id']}.sh — the bot's actions for this step (play.sh commands: site, walk, tpto, stand, press, talk, answer, arrow, winfight, sleep; a second bot for co-op: tools/worldkit/bot.sh start {PORT} Bot2 and [bot] in the commands). Before your fragment the story is at step {prev}, after it it must be at {after} ("a..b": any step from a to b, both included - talk steps between two plan steps may be done by either fragment; a talk to an NPC whose step is passed breaks nothing). No expect and no summary (the bench adds them). Play like a player: no dbg.sh flag/set/next/win and no mc.sh setblock/fill/give; arrow only from 8+ blocks from the target.
The bench's check: lint, the comparison with the plan, then a server: the playthrough of every step up to this one.

THE PLAN'S STEP:
{J(s)}
{("THE STEP'S FIGHTS:" + chr(10) + J(fights)) if fights else ""}
{("RIDDLES:" + chr(10) + J(PLAN.get("riddles"))) if s["mechanic"] == "M6" else ""}

RECIPE {s['mechanic']} (03-mechanics.md):
{rec}

HOOKS (03):
{section("03-mechanics.md", "## The hooks every mechanic uses", chr(10) + "## Recipes")}

FUNCTIONS (API.md): {api("campaign.js", "util.js", "combat.js")}

play.sh (the bot's commands):
{rd("tools/worldkit/play.sh").split("C=${1")[0]}

{"quests.js (do not change; the places' buildings are site_<id>.js, you may import their data)" if split_world() else "structures.js (do not change)"}:
{src(SC + "/quests.js") if split_world() else src(SC + "/structures.js")}

story.js (do not change):
{src(SC + "/story.js")}

The playthrough fragments of the earlier steps: {", ".join(sorted(os.listdir(S + "/tools/play"))) if os.path.isdir(S + "/tools/play") else "none"}"""
    if stage == "fights":
        return f"""{RULES_EN}

STAGE: the fights. Finish FIGHTS in {SC}/story.js (change only FIGHTS and what they need): the fights' goals from the plan (goal), where the monsters come from (spawnFrom → spawns 10–28 blocks from the centre, from two sides if the plan says so), waves that «teach, then test», monster names from the story (in Russian), bosses with phases and messages (07), arenas (arena.barrier from structures.js, entry, r), after — the message after the win (in Russian). Monsters only from the list for children.

PLAN (fights):
{J(PLAN.get("fights"))}

REFERENCE 07-fights.md:
{section("07-fights.md", "# 07", "## Testing a fight")}

structures.js (the arenas' barriers):
{chr(10).join(l for l in src(SC + ("/quests.js" if split_world() else "/structures.js")).split(chr(10)) if "barrier" in l.lower())}

story.js NOW:
{src(SC + "/story.js")}"""
    if stage == "texts":
        return f"""{RULES_EN}

STAGE: texts and characters. In {SC}/story.js rewrite ONLY the texts (the Russian strings: WORLD.intro/victory, the steps' short and text, after, TALK, NPC names may be refined, SIDE title/text/found) — in the world's one voice (world.tone) and with the characters' personalities from the plan. Each character talks in their own way; tasks say what to do and where (with a landmark), up to 4 short paragraphs. Never print the riddle's answer. Do NOT change the structure (ids, flags, steps, coordinates, fights, rewards): the bench compares everything but the texts.

PLAN (world and characters):
{J(sub(["world", "npcs", "steps", "twist", "side", "finale", "riddles"]))}

REFERENCE (05, dialogue):
{section("05-story-data.md", "## Dialogue", "## What the engine")}

story.js NOW:
{src(SC + "/story.js")}"""
    raise ValueError(stage)
if EN: RULES, prompt = RULES_EN, prompt_en
NOTES = json.load(open(os.environ["REVIEW_NOTES"])) if os.environ.get("REVIEW_NOTES") else {}
REPAIR = {}  # stage -> lint lines of a failed final verify (final_repair)
def notes(label, name):
    ks = [label, name] + ([f"step:{label.split('-', 1)[1]}"] if label.startswith("step") else [])
    rp = REPAIR.get(name, [])
    if rp: return T("\n\nИТОГОВАЯ ПРОВЕРКА мира нашла (мир собран, бот его проходит; исправь эти строки в своём файле, не ломая остального):\n",
                    "\n\nTHE FINAL CHECK of the world found (the world is built and the bot plays it; fix these lines in your file without breaking the rest):\n") + \
        "\n".join("- " + short(l, 600) for l in rp)
    its = [i for k in ks for i in NOTES.get(k, [])]
    if not its: return ""
    return T("\n\nЗАМЕЧАНИЯ РЕЦЕНЗЕНТА к готовому миру (мир уже проходится ботом; исправь эти места, не ломая остальное):\n",
             "\n\nTHE REVIEWER'S NOTES on the finished world (the bot already plays it; fix these spots without breaking the rest):\n") + "\n".join(f"- [{i.get('severity')}] {i.get('what')} → {i.get('fix')}" for i in its)
def m11_note(name, i=None):
    """The M11 rules for the agents that build the stones (the recipe goes only to the step agent): 2026-12-08 khavro and bremen,
    2026-12-07 sadko - each time the story gate failed on "a fall from the stepping stones costs nothing" and a handoff to the
    structures agent cost ~10 minutes."""
    if name not in ("site", "structures"): return ""
    st = [x for x in STEPS if x.get("mechanic") == "M11" and (name != "site" or x.get("site") == i or (x.get("details") or {}).get("site") == i)]
    if not st: return ""
    ids = ", ".join(x["id"] for x in st)
    return T(f"\n\nПАРКУР M11 (шаг {ids}): ступени стоят над водой или над ямой глубиной 2+, из которой не выйти на берег пешком "
             "(сухая земля под ступенями, с которой можно дойти до берега, — это прогулка, проверка её не пропустит). Верх крайней ступени "
             "не выше чем на 1 блок над местом, где стоит игрок на берегу; между ступенями 1–2 блока пустоты, каждая следующая выше не больше "
             "чем на 1. siteY() — первый блок воздуха (там стоит игрок): ступень-блок на siteY() — это уже на 1 выше берега.",
             f"\n\nPARKOUR M11 (step {ids}): the stones stand over water or over a pit 2+ deep players cannot walk out of to the bank "
             "(dry ground under the stones that leads back to the bank is a walk, the check fails it). The top of the end stone is at most "
             "1 above where players stand on the bank; 1–2 blocks of air between stones, each next one at most 1 higher. siteY() is the "
             "first air block (where players stand): a stone block at siteY() is already 1 above the bank.")
def kit_note(name, i=None):
    """Engine kits (stability plan, phase 1): a mechanic the engine does whole (twokeys.js for M2) is pointed out to the agents
    that build it - the keys to the structures/site/quests agent, the kit call to the step agent."""
    out = []
    for k, x in enumerate(STEPS):
        if x.get("mechanic") != "M2": continue
        d = x.get("details") or {}; kind = "lever" if "lever" in str(d.get("kind", "")).lower() else "plate"
        grp = f"{x['id']}_keys"
        if name in ("structures", "quests") or (name == "site" and (x.get("site") == i or any(p.get("site") == i for p in d.get("points", []) if isinstance(p, dict)))):
            out.append(T(f"\n\nДВА КЛЮЧА M2 (шаг {x['id']}): ключи строит движок - в FIXTURES добавь ...keyFixtures(\"{grp}\", [[x, z], [x, z]], \"{kind}\") "
                         "(из build.js) в точках плана (details.points), не fixture() по одному.",
                         f"\n\nTWO KEYS M2 (step {x['id']}): the engine builds the keys - add ...keyFixtures(\"{grp}\", [[x, z], [x, z]], \"{kind}\") "
                         "(from build.js) to FIXTURES at the plan's points (details.points), not single fixture() calls."))
        if name == "step" and k == i:
            ws = f", windowSec: {d['windowSec']}" if kind == "lever" and d.get("windowSec") else ""
            play = (f"press {grp}0; press {grp}1" if kind == "lever" else f"stand <x y z плиты {grp}0>")
            out.append(T(f"\n\nМЕХАНИКА M2 - готовый набор движка (twokeys.js), не пиши её сам:\n"
                         f"import {{ twoKeys }} from \"./twokeys.js\";\nconst k = twoKeys({{ flag: \"{x['flag']}\", group: \"{grp}\", kind: \"{kind}\"{ws} }});\n"
                         f"export const HANDLERS = {{}}; HANDLERS.{grp} = k.press;\nexport const TICKS = [k.tick];\nexport const done = k.done;\n"
                         f"(группа - та, что у ключей в FIXTURES; если у них другая, возьми её). Соло, прогресс, звук и флаг набор делает сам. "
                         f"Фрагмент прохождения (бот один = соло): {play}, потом expect.",
                         f"\n\nMECHANIC M2 - a ready engine kit (twokeys.js), do not write it yourself:\n"
                         f"import {{ twoKeys }} from \"./twokeys.js\";\nconst k = twoKeys({{ flag: \"{x['flag']}\", group: \"{grp}\", kind: \"{kind}\"{ws} }});\n"
                         f"export const HANDLERS = {{}}; HANDLERS.{grp} = k.press;\nexport const TICKS = [k.tick];\nexport const done = k.done;\n"
                         f"(the group is the one the keys have in FIXTURES; if theirs differs, use it). The kit does the solo way, progress, sound and the flag. "
                         f"Playthrough fragment (one bot = solo): {play.replace('плиты', 'of plate')}, then expect."))
    # M4: plan fights with an arena - declared once (structures.js ARENAS), named in FIGHTS
    for fid, f in (PLAN.get("fights") or {}).items():
        a = f.get("arena") if isinstance(f, dict) else None
        if not isinstance(a, dict) or not a.get("ring", True): continue
        r = a.get("r", 9); h = a.get("wallHeight", 3); site = f.get("site", "")
        g = next((v for k, v in (("запад", "w"), ("восток", "e"), ("север", "n"), ("юг", "s"), ("west", "w"), ("east", "e"), ("north", "n"), ("south", "s"))
                  if k in str(a.get("gap", "")).lower()), None)
        h = f"{h}, gap: \"{g}\"" if g and g != "w" else h
        if name in ("structures", "quests") or (name == "site" and site == i):
            out.append(T(f"\n\nАРЕНА боя {fid} (M4): одно объявление в structures.js (или в модуле места) - export const ARENAS = {{ {fid}: arena(<x центра>, <z центра>, {r}, {{ h: {h} }}) }} "
                         "(arena из build.js; проход по умолчанию с запада, откуда приходят игроки; gap: \"n\"|\"s\"|\"e\" - если подходят с другой стороны). "
                         "Кольцо, барьер в проходе и числа боя движок добавит сам: не строй ring/barrier арены руками.",
                         f"\n\nARENA of fight {fid} (M4): one declaration in structures.js (or the place's module) - export const ARENAS = {{ {fid}: arena(<centre x>, <centre z>, {r}, {{ h: {h} }}) }} "
                         "(arena from build.js; the gap faces west by default, where players come from; gap: \"n\"|\"s\"|\"e\" if they come from another side). "
                         "The engine adds the ring, the barrier in the gap and the fight's numbers: do not build the arena's ring/barrier by hand."))
        if name in ("story", "fights"):
            out.append(T(f"\n\nБОЙ {fid} с ареной: FIGHTS.{fid} = {{ land, trigger, arena: \"{fid}\", waves... }} - без center, radius, spawns и arena-объекта: "
                         "движок возьмёт их из ARENAS.{fid} в structures.js.",
                         f"\n\nFIGHT {fid} with an arena: FIGHTS.{fid} = {{ land, trigger, arena: \"{fid}\", waves... }} - no center, radius, spawns or arena object: "
                         f"the engine takes them from ARENAS.{fid} in structures.js."))
    return "".join(out)
def fixer(stage, base, fails, tried, n):
    return base + T(f"\n\nЭТО ПОПЫТКА {n}: проверка стенда после прошлой попытки нашла:\n", f"\n\nTHIS IS ATTEMPT {n}: the bench's check after the last attempt found:\n") + \
        "\n".join("- " + short(f, 800) for f in fails) + \
        (T("\n\nУже пробовали (не помогло, не повторяй):\n", "\n\nAlready tried (it did not help, do not repeat it):\n") + "\n".join(tried) if tried else "") + \
        T("\nИсправь причину в файлах этапа.", "\nFix the cause in your stage's files.")

def skeleton():
    """After the map: structures.js with the camp only, a minimal story.js, mechanics.js wiring with no steps (so lint means something)."""
    st = PLAN["world"]["land"]["style"]; n0 = next(iter(PLAN["npcs"])); n = PLAN["npcs"][n0]
    if SPLIT:
        for f in site_files(): os.remove(f"{S}/{SC}/{f}")
        wr(f"{SC}/quests.js", QUESTS_EMPTY); aggregate()
    else:
      if os.path.exists(f"{S}/{SC}/quests.js"): os.remove(f"{S}/{SC}/quests.js")
      wr(f"{SC}/structures.js", f'''// CONTENT: buildings and quest blocks. Only the camp so far; the structures stage writes the rest.
import {{ SITES, siteY }} from "./geo.js";
import {{ P, box, at, disk, ring, ringGap, arena, clearAbove, post, camp, cottage, well, log_, fixture, marker, barrier }} from "./build.js";
export const STRUCTURES = [[SITES.camp.x, () => camp("camp", "{st}")]];
export const BARRIERS = {{}};
export const FIXTURES = [];
export const MARKERS = [];
''')
    t = PLAN["world"]["title"]
    wr(f"{SC}/story.js", f'''// CONTENT: the story as data. A skeleton; the story stage writes it.
import {{ site, SITES }} from "./geo.js";
export const WORLD = {{ title: "§6§l{t}", intro: ["§6§l{t}"], victory: {{ title: "§6§lПобеда!", sub: "§e{t}", text: "§aПобеда!" }} }};
export const JOURNAL = {{ id: "compass", name: "§6Дневник", lore: ["§7Задания и карта."] }};
export const KIT = {{ armor: [["Head", "leather_helmet"], ["Chest", "leather_chestplate"], ["Legs", "leather_leggings"], ["Feet", "leather_boots"]], items: [{{ id: "bread", n: 8 }}] }};
export const REWARDS = {{}};
export const NPCS = {{ {n0}: {{ name: "§6{n["name"]}", pos: site("{n["site"]}", {n["dx"]}, {n["dz"]}), yaw: 0 }} }};
export const CAMPS = [{{ land: 0, name: "Лагерь", pos: site("camp", 0, 4), r: 9 }}];
export const FIGHTS = {{}};
export const CHAPTERS = [{{ land: 0, title: "{t}", twist: {json.dumps(PLAN.get("twist", {}).get("what", "поворот"), ensure_ascii=False)}, steps: [{{ type: "talk", npc: "{n0}", short: "Поговори с героем", text: "Подойди к костру в лагере." }}] }}];
export const SIDE = [];
export const TALK = {{}};
''')
    mechanics()

def same_code(t):
    """story.js with texts stripped, for comparing: whitespace and trailing commas do not count (2026-12-08 bremen split: the texts
    stage failed on `text: "T",` vs `text: "T"\n,` and `{ text: "T" }` vs `{ text: "T", }`). Strings are "T" by then."""
    return re.sub(r",(?=[}\]])", "", re.sub(r"\s+", "", t))
def strip_texts(src):
    """story.js with every string literal that holds Russian text replaced by "T" and comments dropped: the texts stage may change only those.
    A left-to-right scan of the JS (comments, '…', "…", `…`), not a regex: a regex could start at a closing quote and swallow
    the code between two strings (2026-12-07 sadko: `site("camp"T"…` - the check then saw changes that were not there)."""
    out, i, n = [], 0, len(src)
    while i < n:
        c = src[i]
        if src.startswith("//", i): j = src.find("\n", i); j = n if j < 0 else j; i = j; continue
        if src.startswith("/*", i): j = src.find("*/", i + 2); j = n if j < 0 else j + 2; out.append(" "); i = j; continue
        if c in "'\"`":
            j = i + 1
            while j < n and src[j] != c: j += 2 if src[j] == "\\" else 1
            lit = src[i:j + 1]; i = j + 1
            out.append('"T"' if re.search(r"[А-Яа-яЁё]", lit) else lit); continue
        out.append(c); i += 1
    s = "".join(out)
    # paragraphs of the intro / victory text and lore lines may be added or removed (2026-12-07 terem wf#6, sadko); not in choices
    # or any other list: there an index or a count means something
    return re.sub(r'\b(intro|victory|lore)(\s*:\s*\[)\s*(?:"T"\s*,?\s*)+\]', r'\1\2"T"]', s)
def struct_diff(a, b):
    """The first lines where story.js changed besides its texts, for the texts agent (it can't see what the check sees)."""
    import difflib
    # two lines of context: "0.3" alone does not say whose TALK got a new key (2026-12-07 sadko: the agent added tsar."0.3" three times
    # and kept answering that nothing but texts changed)
    d = [l for l in difflib.unified_diff(a.split("\n"), b.split("\n"), "before", "now", n=2, lineterm="") if l[:3] not in ("+++", "---")]
    return "\n".join(l[:200] for l in d[:14])

# "a fall from the stepping stones costs nothing": the stones and what is under them are structures.js (2026-12-07 sadko r3: the
# story stage got the line after its handoff and could not fix it)
HANDOFF = {"story": {"structures": [r"water runs out to (camp|fixture)", r"the arena is open", r"lies right under", r"arena\.barrier .*not in BARRIERS", r"an arena's barrier starts open", r"an arena needs its own barrier", r"a fall from the stepping stones costs nothing", r"too high to jump onto", r"no stepping stones at the step's place"]},
           "fights": {"structures": [r"the arena is open"]},
           # selftest on the server: a barrier's blocks differ from its start state = structures.js builds over it (2026-12-07 terem r5)
           "step": {"structures": [r"water runs out to", r"structure at x=\d+ failed", r"fixture \w+: players can't walk to it", r"fixture \w+: target at .* is covered", r"fixture \w+: minecraft:air at .*\(want", r"marker \w+: minecraft:air at .*\(want", r"barrier \w+: expected (open|closed) at start",
                             r"a fall from the stepping stones costs nothing",
                             # stones/ledges too high above the bank: the blocks are structures.js (2026-12-08 bremen: the step agent
                             # spent 2 x 25 minutes on other y values in its playthrough fragment)
                             r"too high to jump onto", r"no stepping stones at the step's place",
                             # the selftest's line of sight to a target (2026-12-08 bremen: a target behind two walls)
                             r"fixture \w+: target at .* is not visible from where its shooter stands",
                             # a shelf right over a pot or a target (2026-12-09 wordless morozko): lint and play.sh arrow
                             r"lies right under", r"lies right on the target",
                             # a step handler group with no fixtures: the positions come from a site module (structures)
                             r"no fixture in FIXTURES has group"]}}
HANDOFFS = [0]
def to_structures(label, name, n, i, back, gate):
    """Hand FAIL lines whose cause is in the buildings to the structures agent; returns (gate fails, what the handoff broke)."""
    HANDOFFS[0] += 1
    why = short(rd(f"{R}/stages/{label}-{n}/report.md").strip(), 1500)
    text = fixer("structures", prompt("structures"), back + ([T(f"Агент этапа {name} разобрался в причине:\n{why}", f"The agent of the {name} stage looked into the cause:\n{why}")] if why else []), [], HANDOFFS[0] + 1)
    lint_before = {norm(l) for l in lint()[0]}
    agent(f"{label}-to-structures", HANDOFFS[0], text, STRUCT_FILES if split_world() else [rf"{SC}/structures\.js"], MINUTES["structures"])
    f2 = handoff_broke(lint_before, i); fails = gate()
    # the handoff must not break the structures stage's own check (2026-12-07 terem v7c: it did, and the step still counted),
    # nor anything that passed before it (2026-12-07 terem wf#5: fixing two buttons, it put a campfire and moss into two NPCs'
    # spots; those lines name story.js, the step agent may not edit it and failed 3 times)
    while f2 and HANDOFFS[0] < 3:
        HANDOFFS[0] += 1
        text = fixer("structures", prompt("structures"), [T("Твоя прошлая правка построек сломала то, что до неё проходило. "
                     "Строки про story.js (NPC, арены) — тоже из-за твоих блоков: убери или сдвинь свои блоки, story.js не меняй:",
                     "Your last change of the buildings broke what passed before it. The lines about story.js (NPCs, arenas) come from "
                     "your blocks too: remove or move your blocks, do not change story.js:")] + f2, [], HANDOFFS[0] + 1)
        agent(f"{label}-to-structures", HANDOFFS[0], text, STRUCT_FILES if split_world() else [rf"{SC}/structures\.js"], MINUTES["structures"])
        f2 = handoff_broke(lint_before, i); fails = gate()
    log(stage=label, attempt=n, event="handoff to structures", ok=not fails and not f2, structures_ok=not f2, fails=[short(f, 500) for f in (fails + f2)[:8]])
    return fails, f2
def run_stage(name, i=None):
    # up to 3 structures handoffs per stage, not per build (2026-12-09 wordless koschei rerun: steps 0 and 3 used all three; step 4's
    # lamps stood behind the door they open, only the structures agent could move them, and the stage stopped)
    HANDOFFS[0] = 0
    allowed = {"map": lambda: [rf"{SC}/map\.js"], "structures": lambda: STRUCT_FILES if split_world() else [rf"{SC}/structures\.js"],
               "site": lambda: [rf"{SC}/site_{i}\.js"], "quests": lambda: [rf"{SC}/quests\.js"],
               "story": lambda: [rf"{SC}/story\.js"], "fights": lambda: [rf"{SC}/story\.js"], "texts": lambda: [rf"{SC}/story\.js"],
               "step": lambda: [rf"{SC}/step_{STEPS[i]['id']}\.js", rf"tools/play/{i:02d}_{STEPS[i]['id']}\.sh"]}[name]()
    label = name if i is None else (f"site-{i}" if name == "site" else f"step{i:02d}-{STEPS[i]['id']}")
    gate = {"map": gate_map, "structures": gate_structures, "site": lambda: gate_site(i), "quests": gate_structures, "story": gate_story, "step": lambda: step_gate(i),
            "fights": lambda: (gate_story() or server_play(len(STEPS) - 1)), "texts": None}[name]
    before_struct = strip_texts(rd(SC + "/story.js")) if name == "texts" else None
    if name == "texts":
        gate = lambda: (["story.js: something other than texts changed (ids, flags, steps, numbers) - change only the Russian strings. "
                          "Changed (texts shown as \"T\"; - before, + now):\n" + struct_diff(before_struct, strip_texts(rd(SC + "/story.js")))]
                         if same_code(strip_texts(rd(SC + "/story.js"))) != same_code(before_struct) else []) + [l for l in lint()[0] if not l.startswith("FAIL plan npc")]
    fails, tried, prev = [], [], None
    BASE.clear()
    # what the skeletons leave is not this stage's fault - but in the final repair those lines are the job
    if name in ("structures", "site", "quests") and not REPAIR: BASE.update(norm(l) for l in lint()[0])
    for n in range(1, ATTEMPTS + 1):
        if (time.time() - T0) / 60 > LIMIT_MIN: log(event="TOTAL TIME CAP", stage=label); return False
        base = prompt(name, i) + m11_note(name, i) + kit_note(name, i) + notes(label, name)
        agent(label, n, base if n == 1 else fixer(name, base, fails, tried, n), allowed, MINUTES[name])
        t = time.time(); fails = loops() or gate()
        log(stage=label, attempt=n, event="gate", ok=not fails, seconds=round(time.time() - t), fails=[short(f, 500) for f in fails[:8]])
        if not fails: return True
        # a FAIL whose cause is in an earlier stage's file goes back to that stage's agent (2026-12-06 sadko: "the arena is open"
        # came from a hole in the ring in structures.js; the story agent may not edit it and failed 3 times)
        # plan lines the structures stage owns (STRUCT_PATS) go back too, from any later stage (2026-12-07 terem v7c: the structures
        # agent of a handoff moved an M8 target where players can walk; the step agent failed 3 times on "target ... reached on foot")
        back = [f for f in fails if any(re.search(pt, f) for pt in HANDOFF.get(name, {}).get("structures", []))
                or (name != "structures" and f.startswith("FAIL plan") and any(re.search(pt, f) for pt in STRUCT_PATS))]
        if back and HANDOFFS[0] < 3:
            fails, f2 = to_structures(label, name, n, i, back, gate)
            if not fails and not f2: return True
            own = set(fails); fails = fails + [f for f in f2 if f not in fails]
            handed = True
        else: handed, own = False, set(fails)
        # the same FAIL lines after two attempts: a third attempt repeats the second (2026-12-08 bremen: three step attempts, 51
        # minutes, the same six lines - their cause was in structures.js). Lines a later stage cannot fix go to the structures agent
        # once; if they stay, the stage stops here instead of spending another attempt.
        # own: this stage's gate lines only - the structures gate's lines of a handoff (f2) change from try to try and hid the
        # repeat (2026-12-08 khavro: the story gate failed 3 times on one M11 line, the third attempt ran into its 30-minute cap)
        if prev is not None and own == prev:
            if not handed and name in ("story", "fights", "step") and HANDOFFS[0] < 3:
                fails, f2 = to_structures(label, name, n, i, [T(f"Агент этапа {name} ({label}) дважды не смог убрать строки ниже, а постройки "
                                          "он менять не может. Если причина в твоих блоках (высота, место, проход, что под ними) — исправь блоки; "
                                          "если причина не в постройках, ничего не меняй и так и напиши в отчёте.",
                                          f"The agent of the {name} stage ({label}) failed twice to clear the lines below, and it may not change "
                                          "the buildings. If the cause is in your blocks (height, place, passage, what is under them), fix the blocks; "
                                          "if the cause is not in the buildings, change nothing and say so in the report.")] + fails, gate)
                if not fails and not f2: return True
                own = set(fails); fails = fails + [f for f in f2 if f not in fails]
            if own == prev:
                log(stage=label, attempt=n, event="same fails again: stop", fails=[short(f, 300) for f in fails[:4]])
                return False
        prev = own
        rep = f"{R}/stages/{label}-{n}/report.md"
        tried.append(T(f"- попытка {n}: ", f"- attempt {n}: ") + short(rd(rep).strip(), 700).replace("\n", " "))
    return False

def final():
    mechanics(); playthrough(len(STEPS) - 1)
    rc, o = sh(f"WORLDKIT_MAX_PROBLEMS=2000 tools/worldkit/verify.sh {ID} {PFX}", 2700); open(f"{R}/stages/verify-final.txt", "w").write(o)
    ok = "VERIFY PASS" in o
    log(event="final verify", ok=ok, last=o.strip().split("\n")[-1][:300])
    return ok

SIMPLIFIED = []
def simplify_step(i):
    """A step whose stage failed (stability plan, phase 2: a ladder instead of STOP): the bench replaces its mechanic with the
    simplest one of the same place - players reach the step's site - and the build goes on. The agent's module is kept as
    evidence; the step is marked "simplified" in the slot's PLAN.json (plancheck then skips its mechanic's own checks) and in
    <run>/simplified.json (score.sh and coverage.py: verdict PASS-SIMPLIFIED). WF_SIMPLIFY=0 keeps the old STOP."""
    s = STEPS[i]; label = f"step{i:02d}-{s['id']}"
    site = PLAN.get("sites", {}).get(s.get("site") or "", {})
    if s["mechanic"] in ("M4", "M6", "M18") or not site or "x" not in site: return False
    mod = f"{SC}/step_{s['id']}.js"; old = rd(mod) if has_mod(s["id"]) else ""
    if old: wr(f"{R}/stages/{label}-simplified-from-step_{s['id']}.js", old)
    # the module's fixture groups keep empty handlers (its fixtures stay in the world; pressing them does nothing now)
    groups = set(re.findall(r"HANDLERS\s*\.\s*(\w+)\s*=", old)) | set(re.findall(r"^  (\w+)\s*(?::|\([^)]*\)\s*\{)", old, re.M)) - {"if", "for", "while", "switch", "catch", "return", "function"}
    st_src = rd(f"{SC}/structures.js") + "".join(rd(f"{SC}/{f}") for f in os.listdir(f"{S}/{SC}") if f == "quests.js" or f.startswith("site_"))
    groups &= set(re.findall(r"fixture\(\s*[\"'`][\w-]+[\"'`]\s*,\s*[\"'`](\w+)[\"'`]", st_src)) | set(re.findall(r'group:\s*["\'`](\w+)', st_src))
    r = int(site.get("r", 8)) + 3
    def write(gs):
        wr(mod, "\n".join([
            f"// SIMPLIFIED by the bench: the {s['mechanic']} mechanic of this step did not pass its gate; players now only reach {s['site']}",
            f"// (the agent's module: stages/{label}-simplified-from-step_{s['id']}.js in the run folder).",
            'import { step } from "./campaign.js";', 'import { everyone } from "./util.js";',
            # a pressed fixture of the simplified step answers with a hint, not with silence (lint fails a pressed group with an empty handler)
            "export const HANDLERS = {};"] + [f'HANDLERS.{g} = (block, player) => {{ try {{ player?.sendMessage("§7Здесь больше ничего не нужно делать - просто дойдите до этого места."); }} catch {{}} }};' for g in sorted(gs)] + ["export const TICKS = [];",
            f'export function done() {{ return step()?.flag === "{s["flag"]}" && everyone().some((p) => Math.hypot(p.location.x - {site["x"]}, p.location.z - {site["z"]}) <= {r}); }}', ""]))
    write(groups)
    # groups no module handles now (the agent's handlers are gone, or it never wrote a module): empty handlers here
    # (as the final verify sees it: no stubs; a later step's own module, written later, still wins in the wiring)
    mechanics(stubs=False); f, _ = lint()
    more = set(re.findall(r'group "(\w+)" has no HANDLERS\.', "\n".join(f)))
    if more - groups: write(groups | more)
    frag = f"tools/play/{i:02d}_{s['id']}.sh"
    if os.path.exists(f"{S}/{frag}"): wr(f"{R}/stages/{label}-simplified-from-{i:02d}_{s['id']}.sh", rd(frag))
    wr(frag, f"# SIMPLIFIED by the bench: the step is done when players reach {s['site']}\nsite {s['site']}\nsleep 3\n")
    pj = json.load(open(f"{S}/PLAN.json")); pj["steps"][i]["simplified"] = f"{s['mechanic']} -> reach {s['site']}"
    json.dump(pj, open(f"{S}/PLAN.json", "w"), ensure_ascii=False, indent=1)
    t = time.time(); fails = step_gate(i)
    log(stage=label, event="gate", attempt="simplified", ok=not fails, seconds=round(time.time() - t), fails=[short(f, 500) for f in fails[:8]])
    if fails:
        pj["steps"][i].pop("simplified", None); json.dump(pj, open(f"{S}/PLAN.json", "w"), ensure_ascii=False, indent=1)
        return False
    SIMPLIFIED.append({"step": s["id"], "mechanic": s["mechanic"], "now": f"reach {s['site']}"})
    json.dump(SIMPLIFIED, open(f"{R}/simplified.json", "w"), ensure_ascii=False, indent=1)
    log(event="step simplified, going on", stage=label, mechanic=s["mechanic"], site=s["site"])
    return True

SNAP = {}
def main():
    # the world from the template, the plan in the slot
    if not os.path.isdir(f"{S}/addon/{ID}_bp"):
        rc, o = sh(f"tools/worldkit/new-world.sh {ID} '{NAME}' {PFX} 2>&1", 300); log(event="new-world", rc=rc, out=o[-300:])
    os.makedirs(f"{S}/tools/play", exist_ok=True)
    # split: one agent per place, then the quest blocks; review fixes / ONLY name "structures" (the agent over all those files)
    # a replay of one split stage (pipeline/replay.sh --only site-<id> / quests) needs the split list too
    split_only = ONLY and any(o.startswith("site-") or o in ("site", "quests") for o in ONLY)
    build = [("site", sid) for sid in SITE_IDS] + ["quests"] if SPLIT and (not ONLY or split_only) else ["structures"]
    stages = ["map"] + build + ["story"] + [("step", k) for k in range(len(STEPS))] + ["fights", "texts"]
    lab = lambda name, i: name if i is None else (f"site-{i}" if name == "site" else f"step{i:02d}-{STEPS[i]['id']}")
    todo = [lab(*(st if isinstance(st, tuple) else (st, None))) for st in stages]
    if FROM and FROM not in todo: log(event="STOP", why=f"--from {FROM}: no such stage ({', '.join(todo)})"); return 1
    # steps an earlier run simplified (resume): still simplified here
    if os.path.exists(f"{R}/simplified.json"):
        SIMPLIFIED.extend(json.load(open(f"{R}/simplified.json"))); pj = json.load(open(f"{S}/PLAN.json"))
        for st_ in pj.get("steps", []):
            x = next((x for x in SIMPLIFIED if x["step"] == st_["id"]), None)
            if x: st_["simplified"] = f"{x['mechanic']} -> {x['now']}"
        json.dump(pj, open(f"{S}/PLAN.json", "w"), ensure_ascii=False, indent=1)
    started = not FROM
    for st in stages:
        name, i = (st if isinstance(st, tuple) else (st, None))
        label = lab(name, i)
        if label == FROM: started = True; log(event="resume", stage=label)
        if not started: continue
        if ONLY and name not in ONLY and label not in ONLY: continue
        SNAP.clear(); SNAP.update({f: rd(f) for f in (f"{SC}/story.js",)})
        ok = run_stage(name, i)
        if not ok and name == "step" and os.environ.get("WF_SIMPLIFY", "1") == "1" and (time.time() - T0) / 60 < LIMIT_MIN: ok = simplify_step(i)
        for f in os.listdir(f"{S}/{SC}"):
            if f in ("map.js", "structures.js", "story.js", "mechanics.js", "quests.js") or f.startswith(("step_", "site_")): shutil.copy(f"{S}/{SC}/{f}", f"{R}/stages/{label}-final-{f}")
        # the playthrough fragments too: a replay of a later stage (pipeline/replay.sh) starts from this stage's whole state
        if os.path.isdir(f"{S}/tools/play"):
            shutil.rmtree(f"{R}/stages/{label}-final-play", ignore_errors=True); shutil.copytree(f"{S}/tools/play", f"{R}/stages/{label}-final-play")
        if not ok:
            if name in ("fights", "texts"):
                for f, t in SNAP.items(): wr(f, t)
                log(event="stage failed, its changes undone, going on", stage=label); continue
            log(event="STOP", stage=label); return 1
    # STAGED_NO_FINAL=1 (pipeline/replay.sh): only the named stages and their gates - the replay measures a stage, not the world
    if os.environ.get("STAGED_NO_FINAL") == "1": log(event="DONE", verify=None, note="no final verify (STAGED_NO_FINAL)"); return 0
    ok = final()
    if not ok and not ONLY: ok = final_repair()
    log(event="DONE", verify=ok); return 0 if ok else 2

def final_repair():
    """One round after a failed final verify: its lint lines go to the stage whose file fixes them, then the final verify again.
    2026-12-07 sadko: the step gates passed, the final verify failed on 8 lint lines (a step text that never names the plate,
    an arena wider than its radius...), and no stage was asked to fix them: a world the bot won ended as BUILDS."""
    o = rd(f"{R}/stages/verify-final.txt"); shutil.copy(f"{R}/stages/verify-final.txt", f"{R}/stages/verify-final-before-repair.txt")
    lines = [l for l in o.split("\n") if l.startswith("FAIL ") and not any(re.search(a, l) for a in ALLOW)]
    route = {"structures": [], "story": [], "fights": [], "texts": []}; left = []; steps = {}
    pt = rd(PT).split("\n")
    def step_of_line(n):  # the step whose fragment the assembled playthrough has at line n (markers "# ── step <id>")
        for l in reversed(pt[:n]):
            m = re.match(r"# ── step (\w+)", l)
            if m: return next((k for k, st_ in enumerate(STEPS) if st_["id"] == m.group(1)), None)
    for l in lines:
        m = re.match(r"FAIL playthrough line (\d+):", l)
        k = step_of_line(int(m.group(1))) if m else None
        if k is not None: steps.setdefault(k, []).append(l + T(f"  (это строка твоего tools/play/{k:02d}_{STEPS[k]['id']}.sh)", f"  (this is a line of your tools/play/{k:02d}_{STEPS[k]['id']}.sh)"))
        elif re.search(r"never says|formatted differently", l): route["texts"].append(l)
        elif re.search(r"FIGHTS\.|arena", l): route["fights"].append(l)
        elif l.startswith("FAIL structures.js"): route["structures"].append(l)
        elif l.startswith("FAIL story.js"): route["story"].append(l)
        else: left.append(l)
    log(event="final repair", route={k: len(v) for k, v in route.items()} | {f"step{k:02d}": len(v) for k, v in steps.items()},
        not_routed=[short(l, 300) for l in left[:6]])
    if left or not (any(route.values()) or steps): return False
    for k, ls in sorted(steps.items()):
        REPAIR.clear(); REPAIR["step"] = ls
        ok = run_stage("step", k)
        if not ok: log(event="repair stage failed", stage=f"step{k:02d}"); REPAIR.clear(); return False
    for name in ("structures", "story", "fights", "texts"):
        if not route[name]: continue
        REPAIR.clear(); REPAIR[name] = route[name]
        SNAP.clear(); SNAP.update({f: rd(f) for f in [f"{SC}/story.js", f"{SC}/structures.js"] + [f"{SC}/{x}" for x in site_files() + (["quests.js"] if split_world() else [])]})
        ok = run_stage(name, None)
        for f in os.listdir(f"{S}/{SC}"):
            if f in ("structures.js", "story.js", "quests.js") or f.startswith("site_"): shutil.copy(f"{S}/{SC}/{f}", f"{R}/stages/repair-{name}-final-{f}")
        if not ok:
            for f, t in SNAP.items(): wr(f, t)
            log(event="repair stage failed, its changes undone", stage=name); REPAIR.clear(); return False
    REPAIR.clear()
    ok = final(); log(event="final verify after repair", ok=ok); return ok
sys.exit(main())
