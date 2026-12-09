#!/usr/bin/env python3
"""Score one run: sheet coverage (from the pack's content files) + objective checks (from review-auto.txt).
   pipeline/coverage.py <pack dir> <review-auto.txt>  -> JSON"""
import json, os, re, subprocess, sys

pack, review = sys.argv[1], sys.argv[2]
ENGINE = os.environ.get("WF_ENGINE") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "engine")
def template(f):
    """The template file of the engine: a file the agent never really replaced must not earn points."""
    p = os.path.join(ENGINE, "tools/worldkit/template/scripts", f)
    return open(p).read() if os.path.exists(p) else ""
untouched = {}
def rd(f):
    p = os.path.join(pack, "scripts", f); t = open(p).read() if os.path.exists(p) else ""
    tl = {l.strip() for l in template(f).splitlines() if l.strip()}
    own = [l.strip() for l in t.splitlines() if l.strip()]
    same = sum(l in tl for l in own) / len(own) if own else 1
    if not own or same >= 0.7: untouched[f] = round(same, 2); return ""   # still (mostly) the sample: counts as not written
    return t
story, structures, mech, mp = rd("story.js"), rd("structures.js"), rd("mechanics.js"), rd("map.js")
# the staged builder writes each step's code into scripts/step_<id>.js (mechanics.js only wires them): count it as mechanics code
# (2026-12-07 terem wf#6: the M7 counter and the M2 solo rule were in step files and the sheet scored 8/10 instead of 10/10)
_sd = os.path.join(pack, "scripts")
mech += "".join("\n" + open(os.path.join(_sd, f)).read() for f in sorted(os.listdir(_sd)) if f.startswith("step_") and f.endswith(".js")) if os.path.isdir(_sd) else ""
rv = open(review).read()
sec = lambda name: (re.search(r"===== " + re.escape(name) + r".*?\n(.*?)(?=\n===== |\Z)", rv, re.S) or [None, ""])[1]

def m7_counted(story, mech):
    """M7 (find 3 things): markers (MARKERS / state().got) OR an own counter: the M7 step's flag is set in mechanics.js by code that
    checks where players are (Math.hypot / location). 2026-12-05: both v3 fast runs had a correct own counter and were scored as a miss."""
    if re.search(r"MARKERS|\.got\b|\bgot\[", mech): return True
    m = re.search(r"flag\s*:\s*[\"'`](\w+)[\"'`][^{}]{0,300}?mechanic\s*:\s*[\"'`]M7\b", story) or re.search(r"mechanic\s*:\s*[\"'`]M7\b[^{}]{0,300}?flag\s*:\s*[\"'`](\w+)[\"'`]", story)
    if not m: return False
    f = re.escape(m.group(1))
    return bool(re.search(r"setFlag\(\s*[\"'`]%s[\"'`]" % f, mech)) and bool(re.search(r"Math\.hypot|\.location\b", mech))

mech_of = lambda n: bool(re.search(r"mechanic:\s*[\"'`]M%d\b" % n, story))
cov = {
    "pack_created": os.path.isdir(pack),
    "one_land": len(re.findall(r"\bx0\s*:", mp)) == 1,
    # step 1 (2026-12-04): the engine has no "guard" field and (at a068ccf) no main collect step, so the honest check is: a main step
    # marked M7, markers counted by own code in mechanics.js (or a main collect step, if the engine gains one), and spiders near them
    "s1_M7_logs": mech_of(7) and bool(m7_counted(story, mech) or re.search(r"mechanic:\s*[\"'`]M7[\s\S]{0,300}?type\s*:\s*[\"']collect|type\s*:\s*[\"']collect[\"'][^}]*mechanic:\s*[\"'`]M7", story))
                  and bool(re.search(r"spider", story + structures + mech, re.I)),
    "s2_M6_riddle": bool(re.search(r"wrong\s*:", story)) and bool(re.search(r"barrier\s*\(", structures)),
    "s3_M8_targets": mech_of(8) and "target" in structures,
    "s4_M2_levers_solo": mech_of(2) and "lever" in structures and bool(re.search(r"everyone\(\)\.length", mech)),
    "twist": bool(re.search(r"twist\s*:", story)),
    "s5_M4_waves_arena": "waves" in story and bool(re.search(r"arena\s*:", story)),
    "M19_new_house": bool(re.search(r"M19", story + structures + mech)) or len(re.findall(r"barrier\s*\(", structures)) >= 3,
    "side_collect_honey": bool(re.search(r"type\s*:\s*[\"']collect", story)),
    "reward_armor": bool(re.search(r"(chainmail|iron|golden|diamond)_(chestplate|helmet|leggings|boots)", story)),
}
lint = sec("lint")
# 2026-12-06: the s1..s5/M19/honey items are the Teremok sheet's; for another sheet (v7 generated sheets) the sheet coverage is
# in lint-final.txt (plancheck: the world against the plan; compare.py column "plan FAIL"); here only the general items
if not re.search(r"[Тт]еремок", story + mp):
    cov = {"pack_created": cov["pack_created"], "one_land": cov["one_land"],
           "twist": cov["twist"], "reward_armor": cov["reward_armor"]}
fails = [l for l in lint.splitlines() if l.startswith("FAIL") and "under 40 minutes" not in l]
pt = re.findall(r"playthrough: (\d+) passed, (\d+) failed", sec("agent playthrough (one bot)"))
st = re.findall(r"(\d+) passed, (\d+) failed", sec("selftest"))
st2 = re.findall(r"(\d+) passed, (\d+) failed", sec("reset"))
est = re.search(r"estimated playing time ~?(\d+)", lint)
chk = {
    "lint_failures": len(fails) if cov["pack_created"] else None,
    "lint_fail_lines": fails[:8],
    "lint_warnings": len([l for l in lint.splitlines() if l.startswith("warn")]),
    # QUALITY lines (engine tools/worldkit/quality.mjs: texts, riddle style, tuning) - scored here, not part of the verdict
    "quality_issues": len([l for l in lint.splitlines() if l.startswith("QUALITY")]),
    "quality_lines": [l for l in lint.splitlines() if l.startswith("QUALITY")][:8],
    "est_minutes": int(est.group(1)) if est else None,
    "geocheck_ok": "no problems" in sec("geocheck"),
    "server_built": "ready, join port" in sec("testserver"),
    "build_errors": len([l for l in sec("build log").splitlines() if l.strip() and l.strip() != "(end)"]),
    "bot_joined": "joined" in sec("bot"),
    "selftest": "%s/%s" % (st[-1][0], int(st[-1][0]) + int(st[-1][1])) if st else None,
    "selftest_ok": bool(st) and st[-1][1] == "0",
    "playthrough_script": "no playthrough script" not in sec("agent playthrough (one bot)"),
    "playthrough": "%s passed, %s failed" % pt[-1] if pt else None,
    "playthrough_ok": bool(pt) and pt[-1][1] == "0" and int(pt[-1][0]) > 0,
    "reached_victory": bool(re.search(r"done true|PASS step is done", sec("agent playthrough (one bot)") + sec("state after"))),
    "reset_selftest_ok": bool(st2) and st2[-1][1] == "0",
}
ts = sec("testserver"); infra = bool(cov["pack_created"] and not chk["server_built"] and re.search(r"join port \d+ (still closed|did not open)|did not get ready", ts) and "scripts do not load" not in ts
             and not sec("scripts not loaded").strip())  # score.sh saw "[main.js] ran with error": the pack's fault, not the bench's
cov_n = sum(1 for k, v in cov.items() if v and k != "pack_created")
playable = bool(cov["pack_created"] and chk["lint_failures"] == 0 and chk["server_built"] and chk["selftest_ok"])
# steps the staged bench simplified (staged.py simplify_step): a PASS with them is PASS-SIMPLIFIED
_simp = os.path.join(os.path.dirname(os.path.abspath(review)), "simplified.json")
chk["simplified_steps"] = [x["step"] + " (" + x["mechanic"] + " -> " + x["now"] + ")" for x in json.load(open(_simp))] if os.path.exists(_simp) else []
verdict = ("TEMPLATE ONLY" if cov["pack_created"] and {"story.js", "structures.js", "mechanics.js"} <= set(untouched) else
           ("PASS-SIMPLIFIED" if chk["simplified_steps"] else "PASS") if playable and chk["playthrough_ok"] else
           "PLAYABLE-UNTESTED" if playable else
           "BUILDS" if chk["server_built"] else
           "INFRA" if infra else  # the test server failed for a reason other than the pack (scripts load): rescore, it says nothing about the model
           "BROKEN" if cov["pack_created"] else "NOTHING")
print(json.dumps({"verdict": verdict, "coverage": f"{cov_n}/{len(cov) - 1}", "not_written": untouched, "sheet": cov, "checks": chk},
                 ensure_ascii=False, indent=1))
