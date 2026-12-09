// v5 harness (2026-12-05) = v4 + (from the fast-setup runs of 5 Dec: 30-45 min of reading, up to 42 min of hand testing, the first
// verify at 48-55 min although the world was written at 13-32 min):
//  a. verify.sh --quick (overlay-v5): reuses the running test server; the notes below point to it.
//  b. hand-testing cap: MANUAL_NOTE (10) hand test calls (mc.sh/dbg.sh/bot.sh/play.sh/the playthrough/testserver.sh) since the last
//     verify -> note "run verify --quick"; MANUAL_FORCE (20) -> the bench runs verify.sh --quick itself (at most FORCE_MAX (3) times).
//  c. early verify: when all four content files are written and lint passes (only the allowed failure), the bench runs verify.sh
//     once (without a playthrough script it still builds the server and runs selftest), so wrong barriers/NPC spots show up early.
// Below: the v4 header.
// v4 harness (2026-12-04), from the deep analysis of v2/v3 runs (analysis/DEEP-ANALYSIS.md). Replaces verifygate-v3.ts for VARIANT=v4.
// Kept from v3: verify gate on stop, stall note (same failures 3x), manual-loop note, length cut + continue, 45-min verify clock.
// New in v4:
//  1. sheet pin: after a context compaction the task sheet + the done-criterion are put back right after the summary
//     (sheet items lost from a summary were missed in 4 of 13 cases, kept ones in 6 of 78).
//  2. stuck step: the playthrough stops at the same story step in 2 verify runs in a row (failure lines may differ) -> reviewer.
//  3. reviewer: a fresh call of the same model with no history, given only the sheet, the failure and the content files;
//     its diagnosis is added to the tool result. Also on a stall (3x same failures) and on a repeated near-duplicate loop.
//  4. near-duplicate loop: the same command core (cd/export stripped, first pipeline segment) 8 times in the last 12 calls
//     -> note; again after the note -> reviewer (Qwen4 off ran `mc.sh summon arrow ...` ~50 times in 30 min).
//  5. clocks: 25 min and no content file written -> note; 55 min and verify never ran -> the bench runs verify.sh itself
//     and shows the result; 75 min -> "15 minutes left" note.
// Every note is logged to $GUARD_LOG as {"gate": "..."}; reviews are saved to <run>/reviews/<n>.md.
//   pi -e pipeline/verifygate.ts ...   env: GUARD_ID, GUARD_PFX, GUARD_LOG, GUARD_ROOT, SHEET_FILE, REVIEW_MODEL,
//   REVIEW_MAX (3), REVIEW_TOKENS (8000), VERIFY_NUDGES (3), LENGTH_NUDGES (8), WRITE_CLOCK_MIN (25), VERIFY_CLOCK_MIN (45),
//   FORCE_VERIFY_MIN (55), END_CLOCK_MIN (75), VERIFY_CMD (test only: what the forced verify runs),
//   v5: MANUAL_NOTE (10), MANUAL_FORCE (20), FORCE_MAX (3), EARLY_VERIFY (1)
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ID = process.env.GUARD_ID ?? "world";
const PFX = process.env.GUARD_PFX ?? "pfx";
const LOG = process.env.GUARD_LOG;
const root = () => process.env.GUARD_ROOT ?? process.cwd();  // read per call (the offline reviewer test switches it)
const num = (k: string, d: number) => Number(process.env[k] ?? d);
const MAX_NUDGES = num("VERIFY_NUDGES", 3), MAX_LENGTH = num("LENGTH_NUDGES", 8);
const REVIEW_MAX = num("REVIEW_MAX", 3), REVIEW_TOKENS = num("REVIEW_TOKENS", 12000);
// the reviewer thinks even when the builder does not (chat_template_kwargs.enable_thinking works per request on the "off" servers);
// offline test on 4 stuck runs: without thinking the same model rambled in plain text or blamed the wrong step
const REVIEW_THINK = (process.env.REVIEW_THINK ?? "1") === "1";
const WRITE_CLOCK = num("WRITE_CLOCK_MIN", 25), VERIFY_CLOCK = num("VERIFY_CLOCK_MIN", 45);
const FORCE_VERIFY = num("FORCE_VERIFY_MIN", 55), END_CLOCK = num("END_CLOCK_MIN", 75);
const reviewModel = () => process.env.REVIEW_MODEL;
const LLM = join(process.env.WF_PIPELINE ?? ".", "lib", "llm.py");  // WF_PIPELINE: set by lib/env.sh
const VERIFY = `tools/worldkit/verify.sh ${ID} ${PFX}`;
const VERIFY_CMD = process.env.VERIFY_CMD ?? VERIFY;
const QUICK = `${VERIFY} --quick`;
const MANUAL_NOTE = num("MANUAL_NOTE", 10), MANUAL_FORCE = num("MANUAL_FORCE", 20), FORCE_MAX = num("FORCE_MAX", 3);
const EARLY_VERIFY = (process.env.EARLY_VERIFY ?? "1") === "1";
const T0 = Date.now();
const minutes = () => (Date.now() - T0) / 60_000;

type Part = { type: string; text?: string; thinking?: string };
const log = (o: object) => { if (LOG) appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), min: Math.round(minutes()), ...o }) + "\n"); };
const textOf = (c: Part[] | undefined) => (c ?? []).map((p) => (p.type === "text" ? p.text ?? "" : "")).join("");
const read = (p: string, cap: number) => { try { const s = readFileSync(join(root(), p), "utf8"); return s.length > cap ? s.slice(0, cap) + `\n[... ${s.length - cap} more characters]` : s; } catch { return null; } };

// the sheet and the done-criterion from the prompt (prompt-v2.txt layout)
function sheetPin(): string | null {
  const f = process.env.SHEET_FILE; if (!f || !existsSync(f)) return null;
  const p = readFileSync(f, "utf8");
  // the Russian or the English prompt (WF_PROMPT_LANG)
  const at = Math.min(...["СЦЕНАРНЫЙ ЛИСТ:", "SCENARIO SHEET:"].map((m) => p.indexOf(m)).filter((i) => i >= 0), p.length);
  const sheet = p.slice(at < p.length ? at : 0);  // no marker (the review-fix prompt): the whole prompt, as before
  const crit = (p.match(/(Проверка и критерий готовности|Check and done criterion)[\s\S]*?(?=\n\n)/) ?? [""])[0];
  return `[Pinned by the bench after the context was compacted: the summary above may have lost details. The task is still the same.]\n\n${crit}\n\n${sheet}`;
}

// command core for the near-duplicate detector: no leading cd/export/env, first pipeline segment, no redirections
export function core(cmd: string): string {
  // guard.ts puts its memory cap in front of every command ("ulimit -d N 2>/dev/null\n"): not part of what the agent ran
  // (2026-12-09 reference terem: every command read as `ulimit -d 4194304`, a false LOOP note and a review after 8 commands)
  let c = cmd.replace(/^\s*ulimit\s+-d\s+\d+\s+2>\/dev\/null\s*\n/, "").trim();
  for (let i = 0; i < 5; i++) c = c.replace(/^(cd\s+\S+|export\s+[^;&|]+|[A-Z_]+=\S+)\s*(&&|;)\s*/, "");
  if (/<<\s*['"]?\w+/.test(c)) return c.replace(/\s+/g, " ").slice(0, 300);  // a heredoc script: the whole text is the core
  c = c.split(/\s*(?:\||&&|;|\n)\s*/)[0] ?? c;
  c = c.replace(/\s*\d?>\s*\/dev\/null|\s*2>&1/g, "").replace(/^[A-Z_]+=\S+\s+/g, "").replace(/\s+/g, " ").trim();
  // checks run again after every edit are not a loop
  return /(lint|geocheck|content-check)\.mjs|node --check|^(ls|cat|sed|head|tail|grep|wc)\b/.test(c) ? "" : c;
}

// the step the playthrough is stuck at, from the v3 HINT or the first "expected step A, but it is B"
export function stuckStep(text: string): string | null {
  const h = text.match(/the story stays at step (\d+\.\d+)/); if (h) return h[1];
  const f = text.match(/FAIL expected step \S+, but it is (\d+\.\d+)/); return f ? f[1] : null;
}

function runVerify(quick = false): Promise<string> {
  const cmd = quick ? `${VERIFY_CMD} --quick` : VERIFY_CMD;
  return new Promise((res) => execFile("bash", ["-c", `timeout 2400 ${cmd} 2>&1 | tail -80`], { cwd: root(), timeout: 2_500_000, maxBuffer: 1 << 22 },
    (_e, out, err) => res(String(out) + String(err))));
}

let reviews = 0;
export async function review(kind: string, failure: string): Promise<string | null> {
  if (!reviewModel() || reviews >= REVIEW_MAX) return null;
  reviews++;
  const files = [`addon/${ID}_bp/scripts/story.js`, `addon/${ID}_bp/scripts/mechanics.js`, `addon/${ID}_bp/scripts/structures.js`,
    `addon/${ID}_bp/scripts/map.js`, `tools/${ID}-playthrough.sh`];
  const body = files.map((f) => { const s = read(f, 30_000); return s === null ? `### ${f}\n(missing)` : `### ${f}\n\`\`\`\n${s}\n\`\`\``; }).join("\n\n");
  const fail = failure.length > 12_000 ? failure.slice(-12_000) : failure;
  // the signatures: offline the reviewer misread fixture(id, group, x, z, ...) and a script's `walk x z y` - give it the API and play.sh's usage
  const api = read("tools/worldkit/API.md", 14_000);
  const play = (read("tools/worldkit/play.sh", 20_000) ?? "").split("\n").filter((l, i) => i < 60 && l.startsWith("#")).join("\n");
  const ref = (api ? `### tools/worldkit/API.md (engine exports)\n${api}\n\n` : "") + (play ? `### tools/worldkit/play.sh (commands of the playthrough script)\n${play}\n\n` : "");
  const sys = "You are a reviewer for a coding agent that builds a Minecraft Bedrock story world with a script engine. The agent is stuck. " +
    "You see only the task sheet, the failure output and the agent's content files (the engine files are fine and not shown). " +
    "Find the real cause, then answer in at most 20 lines, in English:\nCAUSE: <one or two sentences, name the file and the line or entry>\n" +
    "FIX:\n1. <file>: <the exact change>\n2. ...\nCHECK: <one command to confirm the fix on the running test server, e.g. tools/worldkit/dbg.sh step / col X Z / press <fixture>>\n" +
    "The FIRST failing check is the one that matters: every later FAIL follows from it. For a playthrough that stops at a step, look at that " +
    "step in story.js, the mechanic that should set its flag (mechanics.js), its fixtures/markers (structures.js) and the script's lines for it. " +
    "Say so if the script (playthrough) is wrong rather than the world. Keep the sheet's requirements (distances, counts, co-op, the riddle's choice): " +
    "prefer fixing the script with the ready play.sh commands (arrow, press, answer, stand, walk) over weakening a mechanic. " +
    "If the feature cannot work as built, give the simplest variant that still meets the sheet. Do not rewrite whole files.";
  const user = `STUCK: ${kind}\n\nFAILURE (verify.sh / last commands):\n${fail}\n\n` + (sheetPin() ?? "") + `\n\nREFERENCE (engine and test tools, correct):\n\n${ref}THE AGENT'S FILES:\n\n${body}`;
  const t = Date.now();
  try {
    // one call through pipeline/lib/llm.py (the provider, key and model come from .env)
    const ask = (think: boolean, max: number) => new Promise<string>((res) => {
      const p = execFile("python3", [LLM, "--stdin"], { timeout: 15 * 60_000, maxBuffer: 16 << 20 }, (_e, out) =>
        res(String(out ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim()));
      p.stdin?.end(JSON.stringify({ role: "review", effort: think ? (process.env.REVIEW_EFFORT ?? "high") : "off", max_tokens: max,
        messages: [{ role: "system", content: sys }, { role: "user", content: user }] }));
    });
    let a = await ask(REVIEW_THINK, REVIEW_TOKENS);
    if (!a && REVIEW_THINK) { log({ gate: "review", kind, note: "empty answer with thinking (budget used up), asking again without" }); a = await ask(false, 4000); }
    if (a.length > 4000) a = a.slice(0, 4000) + "\n[... cut]";
    if (LOG) { const d = join(dirname(LOG), "reviews"); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${reviews}.md`), `# ${kind} (min ${Math.round(minutes())}, ${Date.now() - t} ms)\n\n## answer\n${a}\n\n## prompt (${user.length} chars)\n${user}\n`); }
    log({ gate: "review", kind, ms: Date.now() - t, promptChars: user.length, answerChars: a.length });
    return a || null;
  } catch (e) {
    log({ gate: "review", kind, ms: Date.now() - t, error: String(e).slice(0, 200) });
    return null;
  }
}
const reviewNote = (a: string) =>
  `REVIEW (a second look by a fresh reviewer that saw only the sheet, this failure and your content files - check its claims against the code before you act):\n${a}`;

export default function (pi: ExtensionAPI) {
  let ran = 0, last: "pass" | "fail" | null = null, lastFail = "", nudges = 0;
  let sig = "", streak = 0, stuck = "", stuckStreak = 0;
  const reviewedKeys = new Set<string>();
  let starts = 0, manualPlay = 0, manualSelf = 0, loopNotes = 0;
  let lengthCuts = 0, clockNoted = false, writeNoted = false, endNoted = false, forced = false, wroteContent = false;
  let manual = 0, manualNoted = false, manualForced = 0, early = false; const written = new Set<string>();
  const cores: string[] = []; const dupNoted = new Map<string, number>();

  // one verify result (the agent's own run or the forced one): update state, return notes
  async function onVerify(text: string): Promise<string[]> {
    const notes: string[] = [];
    ran++; starts = manualPlay = manualSelf = 0; manual = 0; manualNoted = false;
    if (/VERIFY PASS/.test(text)) { last = "pass"; sig = ""; streak = 0; stuck = ""; stuckStreak = 0; return notes; }
    const m = text.match(/VERIFY FAIL: .*/g);
    last = "fail";
    lastFail = m ? m[m.length - 1] : "verify.sh printed no verdict (did it time out? give the bash call timeout 2400)";
    const s = (text.match(/^.*\bFAIL\b.*$/gm) ?? []).map((l) => l.replace(/\(\d\d:\d\d:\d\d\)/g, "").trim()).join("\n");
    streak = s && s === sig ? streak + 1 : 1; sig = s;
    const st = stuckStep(text);
    stuckStreak = st && st === stuck ? stuckStreak + 1 : st ? 1 : 0; stuck = st ?? "";
    if (streak >= 3) {
      notes.push(
        `STALL: this is verify run ${streak} in a row with exactly the same failures - your last changes did not reach the cause.\n` +
        `Stop repeating the same kind of edit. Read EVERY FAIL line above (not only the first stage), and for each one find the code\n` +
        `that produces it (grep the block, fixture, NPC or step name in addon/${ID}_bp/scripts and in tools/${ID}-playthrough.sh).\n` +
        `Check your idea on the running server before the next verify (tools/worldkit/dbg.sh -c mc-${ID}-test col X Z, step, selftest).\n` +
        `If a feature cannot be made to work, simplify it (the sheet allows "the closest variant") instead of trying again.`);
      log({ gate: "stall", streak, fail: lastFail });
    }
    const key = streak >= 3 ? `stall:${s.slice(0, 200)}` : stuckStreak >= 2 ? `stuck:${stuck}` : "";
    if (key && !reviewedKeys.has(key)) {
      reviewedKeys.add(key);
      const kind = key.startsWith("stall") ? `verify.sh failed ${streak} times in a row with the same failures` :
        `the playthrough stops at story step ${stuck} in ${stuckStreak} verify runs in a row: that step never completes` +
        ((text.match(new RegExp(`\\(step ${stuck.replace(".", "\\.")}: ([^|]*)`)) ?? [])[1] ? ` (step ${stuck}: ${(text.match(new RegExp(`\\(step ${stuck.replace(".", "\\.")}: ([^|]*)`)) ?? [])[1].trim()})` : "") +
        `; all later FAILs follow from it`;
      if (key.startsWith("stuck")) log({ gate: "stuck", step: stuck, n: stuckStreak });
      const a = await review(kind, text);
      if (a) notes.push(reviewNote(a));
    }
    return notes;
  }

  pi.on("tool_result", async (event) => {
    const notes: string[] = [];
    let extra = "";
    const input = event.input as { command?: string; path?: string };
    if (event.toolName === "write" || event.toolName === "edit") {
      const cm = String(input.path ?? "").match(/\/(map|structures|story|mechanics)\.js$/);
      if (cm) { wroteContent = true; written.add(cm[1]); }
      cores.push(`${event.toolName}:${input.path}`); if (cores.length > 12) cores.shift();
    }
    if (event.toolName === "bash") {
      const cmd = String(input.command ?? "").replace(/^\s*ulimit\s+-d\s+\d+\s+2>\/dev\/null\s*\n/, ""); // without guard.ts's memory cap
      const text = textOf(event.content as Part[]);
      if (/verify\.sh\s+\w+\s+\w+/.test(cmd) && !/^\s*(cat|sed|head|tail|grep|less)\b/.test(cmd)) notes.push(...(await onVerify(text)));
      else {
        if (/(cat\s*>|tee\s|>\s*\S*(map|structures|story|mechanics)\.js)/.test(cmd)) {
          wroteContent ||= /(map|structures|story|mechanics)\.js/.test(cmd);
          for (const f of ["map", "structures", "story", "mechanics"]) if (new RegExp(`(>|tee\\s+)\\s*\\S*${f}\\.js`).test(cmd)) written.add(f);
        }
        // v5 b: hand testing since the last verify
        if (/(mc|dbg|bot|play|testserver)\.sh\b/.test(cmd) || new RegExp(`${ID}-playthrough\\.sh`).test(cmd) && !/\b(sed|cat|head|tail|grep)\b/.test(cmd)) manual++;
        // v5 c: early verify once all four files are written and lint passes
        if (EARLY_VERIFY && !early && ran === 0 && written.size === 4 && /lint\.mjs/.test(cmd)) {
          const n = Number((text.match(/(\d+) failure\(s\)/) ?? [])[1] ?? 99), allowed = (text.match(/^FAIL.*under 40 minutes/gm) ?? []).length;
          if (n - allowed === 0) {
            early = true;
            log({ gate: "early-verify", start: true });
            const out = await runVerify();
            const vn = await onVerify(out);
            extra += `\n\nAll four files are written and lint passes, so the bench ran ${VERIFY} for you now (the world is checked on a real server early;\n` +
              `without tools/${ID}-playthrough.sh it stops after selftest). Its output:\n${out.slice(-8000)}`;
            notes.push(`Fix what it names. The test server is kept after a FAIL: after a fix of story.js/mechanics.js/the script run ${QUICK} (1-5 min);\n` +
              `after a change of map.js or structures.js run ${VERIFY}.`, ...vn);
            log({ gate: "early-verify", result: last, fail: lastFail });
          }
        }
        if (/testserver\.sh\s+start/.test(cmd)) starts++;
        if (new RegExp(`${ID}-playthrough\\.sh`).test(cmd) && /\bbash\b|^\s*\.?\/?tools\//.test(cmd) && !/\b(sed|cat|head|tail|grep|nano|vi)\b/.test(cmd)) manualPlay++;
        if (/dbg\.sh.*\bselftest\b/.test(cmd)) manualSelf++;
        const n = starts + manualPlay + Math.floor(manualSelf / 2);
        if (n >= 4 && n >= (loopNotes + 1) * 4) {
          loopNotes++;
          notes.push(
            `NOTE: since the last ${VERIFY} you started the test server ${starts}x, ran the playthrough by hand ${manualPlay}x and selftest ${manualSelf}x.\n` +
            `verify.sh does all of it in one go (fresh server, bot, selftest, playthrough, reset) and names every failure with a hint.\n` +
            `Run it now: ${QUICK}  (reuses the running server; foreground, bash timeout 2400).`);
          log({ gate: "manual-loop", starts, manualPlay, manualSelf });
        }
        // near-duplicate loop
        const c = core(cmd); cores.push(c); if (cores.length > 12) cores.shift();
        const same = cores.filter((x) => x === c).length;
        if (c && same >= 8) {
          const prev = dupNoted.get(c);
          if (prev === undefined) {
            dupNoted.set(c, cores.length);
            notes.push(`LOOP: you ran \`${c.slice(0, 120)}\` ${same} times in your last ${cores.length} commands and it does not get you further.\n` +
              `Stop and change the approach: read the code that should react to it (grep the names in addon/${ID}_bp/scripts), use the\n` +
              `ready helpers (tools/worldkit/play.sh: arrow, press, tpto, expect; tools/worldkit/dbg.sh), or run ${VERIFY} for a full check with hints.`);
            log({ gate: "dup-loop", core: c.slice(0, 160), n: same });
            cores.length = 0;
          } else if (!reviewedKeys.has(`loop:${c}`)) {
            reviewedKeys.add(`loop:${c}`);
            log({ gate: "dup-loop", core: c.slice(0, 160), n: same, again: true });
            const a = await review(`the agent keeps running the same command (\`${c.slice(0, 160)}\`, ${same} of its last 12 commands, also after a note); its last output is below`,
              `$ ${cmd}\n${text.slice(-6000)}`);
            notes.push(a ? reviewNote(a) : `LOOP again: \`${c.slice(0, 120)}\` - stop repeating it; run ${VERIFY} instead.`);
            cores.length = 0;
          }
        }
      }
    }
    if (manual >= MANUAL_FORCE && manualForced < FORCE_MAX && ran + manualForced < 99) {
      manualForced++;
      log({ gate: "manual-force", n: manual, k: manualForced });
      const out = await runVerify(true);
      const vn = await onVerify(out);
      extra += `\n\nYou made ${MANUAL_FORCE} hand test calls since the last verify, so the bench ran ${QUICK} for you. Its output:\n${out.slice(-8000)}`;
      notes.push(`Use verify instead of checking by hand: ${QUICK} after a fix of story.js/mechanics.js/the script (it reuses the server), ${VERIFY} after map.js/structures.js.`, ...vn);
      log({ gate: "manual-force", result: last, fail: lastFail });
    } else if (manual >= MANUAL_NOTE && !manualNoted) {
      manualNoted = true;
      notes.push(`NOTE: ${manual} hand test calls (mc.sh/dbg.sh/bot.sh/play.sh/the playthrough) since the last verify. ${QUICK} checks all of it in 1-5 minutes\n` +
        `on the running server (selftest, your playthrough, reset) and names every failure with a hint - run it now instead of testing by hand.`);
      log({ gate: "manual-note", n: manual });
    }
    const t = minutes();
    if (!writeNoted && !wroteContent && t > WRITE_CLOCK) {
      writeNoted = true;
      notes.push(`TIME: ${WRITE_CLOCK} minutes have passed and none of map.js, structures.js, story.js, mechanics.js is written yet. You have read enough:\n` +
        `write map.js now, then structures.js, story.js, mechanics.js (tools/worldkit/API.md lists every engine function), and check with lint.`);
      log({ gate: "write-clock" });
    }
    if (!clockNoted && ran === 0 && t > VERIFY_CLOCK) {
      clockNoted = true;
      notes.push(`TIME: ${VERIFY_CLOCK} minutes have passed and ${VERIFY} has not run yet. Write tools/${ID}-playthrough.sh now (if it is missing) and run verify.sh: it shows what is still broken while there is time to fix it.`);
      log({ gate: "clock" });
    }
    if (!forced && ran === 0 && t > FORCE_VERIFY) {
      forced = true;
      log({ gate: "forced-verify", start: true });
      const out = await runVerify();
      const vn = await onVerify(out);
      extra = `\n\nThe bench ran ${VERIFY} for you (${FORCE_VERIFY} minutes passed without it). Its output:\n${out.slice(-8000)}`;
      notes.push(`Fix what it names and run verify yourself after each fix: ${QUICK} after story.js/mechanics.js/script fixes (the server is kept), ${VERIFY} after map.js/structures.js.`, ...vn);
      log({ gate: "forced-verify", result: last, fail: lastFail });
    }
    if (!endNoted && t > END_CLOCK) {
      endNoted = true;
      notes.push(`TIME: about ${Math.round(num("LIMIT", 5400) / 60) - END_CLOCK} minutes are left. No big rewrites now: fix the first failure, run ${QUICK} (1-5 minutes; ${VERIFY} ~6-10),\n` +
        `then write the report. A verify started in the last 6 minutes will not finish.`);
      log({ gate: "end-clock" });
    }
    if (!notes.length && !extra) return;
    return { content: [...(event.content ?? []), { type: "text", text: extra + "\n\n" + notes.join("\n\n") }] };
  });

  // sheet pin: after a compaction, put the sheet right after the summary (not saved in the session: added to every request)
  const pin = sheetPin();
  pi.on("context", async (event) => {
    if (!pin) return;
    const msgs = event.messages as { role: string; customType?: string }[];
    let i = -1; msgs.forEach((m, k) => { if (m.role === "compactionSummary") i = k; });
    if (i < 0) return;
    const out = [...event.messages];
    out.splice(i + 1, 0, { role: "custom", customType: "sheet-pin", content: pin, display: false, timestamp: Date.now() } as never);
    return { messages: out };
  });
  pi.on("session_compact", async () => { log({ gate: "sheet-pin", chars: pin?.length ?? 0 }); });

  // a reply cut at the output-token limit: keep only its start in the context (as v3)
  pi.on("message_end", async (event) => {
    const msg = event.message as { role: string; stopReason?: string; content?: Part[] };
    if (msg.role !== "assistant" || msg.stopReason !== "length") return;
    const parts = (msg.content ?? []).filter((p) => p.type === "text" || p.type === "thinking").map((p) => {
      const k = p.type === "text" ? "text" : "thinking";
      const s = String((p as Record<string, unknown>)[k] ?? "");
      return s.length > 1500 ? { ...p, [k]: s.slice(0, 1500) + `\n[... ${s.length - 1500} more characters cut by the bench: the reply hit the output-token limit]` } : p;
    });
    log({ gate: "length-cut", chars: (msg.content ?? []).reduce((a, p) => a + String(p.text ?? p.thinking ?? "").length, 0) });
    return { message: { ...(event.message as object), content: parts.length ? parts : [{ type: "text", text: "[reply cut at the output-token limit]" }] } as typeof event.message };
  });

  pi.on("turn_end", async (event) => {
    const msg = (event as { message?: { stopReason?: string } }).message;
    if (msg?.stopReason !== "length" || lengthCuts >= MAX_LENGTH) return;
    lengthCuts++;
    log({ gate: "length", n: lengthCuts });
    return {
      entries: [...((event as { entries?: unknown[] }).entries ?? []) as never[], {
        type: "custom_message", customType: "length-gate", display: true,
        content: `Your last reply was cut off: it reached the output-token limit without a tool call (it went on too long, or repeated the same words).\n` +
          `Do not plan everything in one reply. Make ONE tool call now - write or edit the next file, or run the next command - and keep each reply short.\n` +
          `(cut ${lengthCuts} of ${MAX_LENGTH})`,
      }],
      continue: true,
    };
  });

  pi.on("agent_before_settle", async (event) => {
    if (event.outcome !== "completed" || last === "pass" || nudges >= MAX_NUDGES) return;
    nudges++;
    const why = ran === 0 ? "You have not run the verification yet." : `The last verification failed:\n${lastFail}`;
    const content =
      `The task is not finished: it is done only when this command prints VERIFY PASS:\n  ${VERIFY}\n` +
      `(foreground, bash timeout 2400; it starts the test server itself - testserver.sh, bot.sh, mc.sh and dbg.sh are allowed).\n` +
      `${why}\nFix the cause, run verify.sh again, and when it passes write the report. (reminder ${nudges} of ${MAX_NUDGES})`;
    log({ gate: "verify", nudge: nudges, ran, last, lastFail });
    return { entries: [...event.entries, { type: "custom_message", customType: "verify-gate", content, display: true }], continue: true };
  });
}
