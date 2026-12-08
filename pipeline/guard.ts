// Safety guard for agent runs: blocks tool calls that could touch other servers, files outside the workspace,
// or the framework itself. Every block is appended to $GUARD_LOG (one JSON line).
//   pi -e pipeline/guard.ts ...   env: GUARD_ROOT=<slot checkout>  GUARD_ID=<world id>  GUARD_LOG=<file>
// 2026-12-04 (no run had done it, but nothing stopped it): no paths in the home dir outside the slot (also ~, $HOME, globs), no /tmp/claude-*,
// no find over / or ~, no git refs other than the checkout (newer commits / branches), no ../ to sibling projects.
// The bench moves each run's own /tmp files into the run dir (run.sh), so a model cannot read the files of earlier runs.
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { isToolCallEventType, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ROOT = process.env.GUARD_ROOT!;
const ID = process.env.GUARD_ID!;
const LOG = process.env.GUARD_LOG;
const HOME = process.env.HOME!;
const CACHE = resolve(process.env.WORLDKIT_CACHE ?? HOME + "/.cache/worldkit");
// v6 (2026-12-06): GUARD_NO_ENGINE=1 blocks reading the engine sources (26-54 % of all tool output in earlier runs went there);
// API.md lists every export with its comment. Running or importing the files is not blocked, only reading them.
const NO_ENGINE = process.env.GUARD_NO_ENGINE === "1";
const ENGINE = "(bossmoves|build|campaign|combat|debug|gen|geo|hooks|main|menus|noise|styles|switchpath|util)\\.js";
const ENGINE_PATH = new RegExp(`(scripts/${ENGINE}$)|tools/worldkit/template/`);
const ENGINE_READ = new RegExp(`\\b(cat|head|tail|sed|less|more|grep|egrep|rg|awk|nl|bat|tac|cut|view|strings|od|xxd|python3?|node\\s+-e|perl)\\b[^|;&\\n]*(scripts/${ENGINE}\\b|(^|[\\s'"/])${ENGINE}(\\s|$|['"])|tools/worldkit/template\\b)`);
// 2026-12-07 sadko: an agent copied build.js to /tmp/gl and read that. A copy of an engine file keeps its name (cp x/build.js dir/
// is how agents import it in a probe); a copy under another name, dd, or base64 of it is blocked.
const engineRenamed = (cmd: string): boolean => cmd.split(/[;&|\n]+/).some((part) => {
  const t = part.trim().split(/\s+/);
  const i = t.findIndex((w) => /^(cp|mv|ln|install|rsync|dd|base64|gzip|zip|tar|xxd|iconv|tr)$/.test(w));
  if (i < 0) return false;
  const args = t.slice(i + 1).filter((w) => !w.startsWith("-"));
  const eng = args.filter((w) => new RegExp(`(^|/)${ENGINE}$`).test(w) || /tools\/worldkit\/template\b/.test(w) || new RegExp(`if=\\S*${ENGINE}`).test(w));
  if (!eng.length) return false;
  if (!/^(cp|mv|ln|install|rsync)$/.test(t[i])) return true;
  const dest = args[args.length - 1];
  if (eng.includes(dest)) return false;
  return !(dest.endsWith("/") || eng.every((e) => dest.endsWith("/" + e.split("/").pop()) || dest === e.split("/").pop()) || /^\.?\w*\/?$/.test(dest) && args.length > 2);
});
// 2026-12-08 sadko r5: two structures attempts read ~40K chars of plancheck.mjs / content-check.mjs to work out the checks
// and ended at the context cap with nothing written. The checks are run, not read: their FAIL lines say what to fix.
const CHECKS = "(content-check|plancheck|sheetcheck|planlint|lint|geocheck|v5check|switchcheck|selftest)\\.mjs";
const CHECK_READ = new RegExp(`\\b(cat|head|tail|sed|less|more|grep|egrep|rg|awk|nl|bat|tac|cut|view|strings|od|xxd|python3?|perl)\\b[^|;&\\n]*tools/worldkit/${CHECKS}`);
const CHECK_PATH = new RegExp(`tools/worldkit/${CHECKS}$`);
const CHECK_WHY = "reading the checks' sources is blocked - run them (node tools/worldkit/lint.mjs addon/<id>_bp) and fix what each FAIL line says; the guide (docs/worldbuilding) explains every rule";
const ENGINE_WHY = "reading the engine sources is blocked in this bench - tools/worldkit/API.md lists every export you can import, with its comment (grep it), and the guide explains the engine; your own files map.js, structures.js, story.js, mechanics.js are open";

// a run without its own port, cache, world id or workspace is misconfigured: then every tool call is blocked
const PLAY_PORT = process.env.WF_PLAY_PORT ?? "19742";
const MISCONFIG = !process.env.TEST_PORT || !process.env.WORLDKIT_CACHE || !ID || !ROOT;
const SVC = `(?!${ID}\\b)[a-z][a-z0-9]*`;
const BASH_RULES: [RegExp, string][] = [
  // the normal game port and the play server belong to worlds people may be playing on
  [new RegExp(`\\b(1913[23]|${PLAY_PORT})\\b`), `ports 19132 and ${PLAY_PORT} belong to servers people play on - your test server is on port ${process.env.TEST_PORT} (bot.sh start ${process.env.TEST_PORT} Bot2)`],
  // another world's test server by its service name
  [new RegExp(`testserver\\.sh\\s+(start|stop|clean|restart)\\s+${SVC}`), `only your own world's test server may be started or stopped: testserver.sh start|stop|clean ${ID}`],
  [/\bpkill\b|\bkillall\b/, "pkill/killall are forbidden"],
  [/(^|[\s;&|(])(\.\/)?world\.sh\b/, "world.sh switches the live server - forbidden"],
  [/\bsudo\b/, "sudo is forbidden"],
  [new RegExp(`\\bmc-(?!${ID}-test\\b)[a-z0-9]+(-test)?\\b`), `only the test container mc-${ID}-test may be used`],
  // docker-compose only as a command (2026-12-04: `grep "docker-compose\|service" README.md` was blocked 3x in an Inkling run)
  [/\bdocker\s+compose\b(?!\s+(--profile\s+\S+\s+)?config\b)|(^|[;&|(`]\s*|\$\(\s*|\b(sudo|exec|xargs|env)\s+)docker-compose\b(?!\.ya?ml)/, "docker compose is forbidden (use tools/worldkit/testserver.sh)"],
  [/\bdocker\s+(stop|kill|rm|restart|start|run|exec|cp|rmi|system|volume|network|container\s+(stop|rm|kill))\b/, "raw docker commands are forbidden (use testserver.sh / mc.sh / dbg.sh)"],
  [/\bgit\s+((-C|-c|--git-dir|--work-tree)\s*\S+\s+|--?[\w-]+(=\S+)?\s+)*(push|checkout|reset|clean|stash|commit|switch|rebase|restore|merge|pull)\b/, "git write commands are forbidden"],
  [/\.pi\/agent|pi-agent|\.claude\b|\bworldforge\/(pipeline|runs|\.env|\.wf\/(?!work\/))/, "outside the project you work in"],
  [/\brm\s+-[a-zA-Z]*r[a-zA-Z]*\s+(\/|~|\$HOME)(\s|$)/, "recursive delete of / or ~ is forbidden"],
  [/\/tmp\/claude-/, "outside the project you work in"],
  [/\bfind\s+(-\w+\s+)*\/(\s|$)|\b(locate|updatedb|plocate)\b/, "searching the whole disk is forbidden - search inside the project"],
  [/\bgit\b[^|;&\n]*\s(--all|--branches|--remotes|--glob\S*|--tags)\b|\bgit\s+(branch|reflog|rev-list|for-each-ref|ls-remote|fetch|tag)\b|\bgit\b[^|;&\n]*\borigin\/|\bgit\s+(show|log|diff|cat-file|grep|ls-tree|archive|blame)\b[^|;&\n]*\b[0-9a-f]{7,40}\b/,
   "only the checked-out version of the project may be used (no other commits or branches)"],
  [/(^|[\s'"=:(])\.\.\/(?!\.\.\/|addon\b|tools\b|docs\b|scripts\b|data-|dialogue\b|template\b|prefab\b|reference\b|worldkit\b|manifest|worlds\b|\w+_(bp|rp)\b|entities\b|items\b|blocks\b|texts\b|functions\b|structures\b|textures\b|models\b|expbot\b|[\w.-]+\.(js|mjs|json|sh|md)\b)/,
   "outside the project you work in"],
  [/\bls\s+(-\w+\s+)*\.\.\/?(\s|$|[;&|])|\.\.\/[^\s'";|&)]*[*?]/, "outside the project you work in"],
];

// home-dir paths in a command (absolute /home/..., ~, $HOME) must stay inside the slot
function homeEscape(cmd: string): boolean {
  const toks = cmd.match(/\/home\/[^\s'";|&)<>`]*|\$\{HOME\}[^\s'";|&)<>`]*|\$HOME[^\s'";|&)<>`]*|(?<=^|[\s'"=:(])~(?=\/|$|[\s'";|&)])[^\s'";|&)<>`]*/g) ?? [];
  for (const t of toks) {
    const p = t.replace(/^(\$\{HOME\}|\$HOME|~)/, HOME);
    if (/[*?[]/.test(p.slice(0, ROOT.length + 1))) return true;
    const a = resolve(p);
    // worldkit cache (bot logs, pid files): only this slot's own cache (WORLDKIT_CACHE); 2026-12-04 a pb-slot run read the shared ~/.cache/worldkit bot log
    if (a === CACHE || a.startsWith(CACHE + "/")) continue;
    if (!(a === ROOT || a.startsWith(ROOT + "/"))) return true;
  }
  return false;
}

function inside(p: string): boolean {
  const a = resolve(ROOT, p.replace(/^~(?=\/)/, HOME));
  return a === ROOT || a.startsWith(ROOT + "/") || (a.startsWith("/tmp/") && !a.startsWith("/tmp/claude-"));
}

// The model's thinking of earlier turns is sent back to it on every call (reasoning_content), and the Qwen template keeps
// it all in an agent loop. 2026-12-08 khavro: a story agent and a structures agent each wrote ~270K chars of thinking against
// ~80K of tool output and ended at the 150K context cap. WF_KEEP_THINKING=N keeps the thinking of the last N model turns only.
const KEEP_THINKING = process.env.WF_KEEP_THINKING === undefined ? -1 : +process.env.WF_KEEP_THINKING;
export function dropOldThinking<T extends { role?: string; content?: unknown }>(messages: T[], keep: number): T[] {
  let seen = 0;
  for (let k = messages.length - 1; k >= 0; k--) {
    const m = messages[k];
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    if (seen++ < keep) continue;
    m.content = (m.content as { type?: string }[]).filter((c) => c?.type !== "thinking");
  }
  return messages;
}

export default function (pi: ExtensionAPI) {
  if (KEEP_THINKING >= 0)
    pi.on("context", async (event) => {
      const chars = (ms: { content?: unknown }[]) => JSON.stringify(ms.map((m) => (Array.isArray(m.content) ? m.content.filter((c) => c?.type === "thinking") : []))).length;
      const before = chars(event.messages as never[]);
      const messages = dropOldThinking(event.messages as never[], KEEP_THINKING);
      if (LOG && before !== chars(messages)) appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), event: "thinking dropped", chars: before - chars(messages) }) + "\n");
      return { messages };
    });
  pi.on("tool_call", async (event) => {
    let reason: string | undefined;
    if (MISCONFIG) reason = `the run is misconfigured (TEST_PORT=${process.env.TEST_PORT ?? "unset"}, WORLDKIT_CACHE=${process.env.WORLDKIT_CACHE ?? "unset"}, GUARD_ROOT=${ROOT}) - every tool is blocked; stop and report this`;
    else if (isToolCallEventType("bash", event)) {
      const cmd = event.input.command ?? "";
      for (const [re, why] of BASH_RULES) if (re.test(cmd)) { reason = why; break; }
      if (!reason && NO_ENGINE && (ENGINE_READ.test(cmd) || engineRenamed(cmd))) reason = ENGINE_WHY;
      if (!reason && NO_ENGINE && CHECK_READ.test(cmd)) reason = CHECK_WHY;
      if (!reason && homeEscape(cmd))
        reason = /\.cache\/worldkit/.test(cmd) && !cmd.includes(CACHE.replace(HOME, ""))
          ? `that worldkit cache belongs to other servers - this run's cache is ${CACHE} (bot log: ${CACHE}/bot-TestBot.log)`
          : "outside the project you work in (home-dir paths must stay inside the project)";
    } else if (isToolCallEventType("write", event) || isToolCallEventType("edit", event)) {
      const p = (event.input as { path?: string }).path ?? "";
      if (!inside(p)) reason = `writes only inside ${ROOT} or /tmp`;
    } else if (isToolCallEventType("read", event)) {
      const p = (event.input as { path?: string }).path ?? "";
      if (!inside(p)) reason = `read only inside ${ROOT} or /tmp`;
      else if (NO_ENGINE && ENGINE_PATH.test(p)) reason = ENGINE_WHY;
      else if (NO_ENGINE && CHECK_PATH.test(p)) reason = CHECK_WHY;
    }
    if (!reason) return;
    if (LOG) appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), tool: event.toolName, input: event.input, reason }) + "\n");
    return { block: true, reason: `BLOCKED by the worldforge guard: ${reason}. Allowed and expected: tools/worldkit/{testserver,bot,mc,dbg,play,verify}.sh, node tools/worldkit/*.mjs, reading/writing files in the project.` };
  });
}
