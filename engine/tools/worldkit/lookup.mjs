// Short answers from the reference material (docs/worldbuilding/reference), so nobody has to read
// megabytes of type definitions or JSON. Run `node tools/worldkit/lookup.mjs help`.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REF = join(dirname(fileURLToPath(import.meta.url)), "../../docs/worldbuilding/reference");
const HELP = `Usage: node tools/worldkit/lookup.mjs <what> <name>

  api Entity                 members of a Script API class/interface/enum (one line each)
  api Entity.teleport        full documentation and signature of one member (--full adds examples)
  api-search waypoint        API names containing the text
  block stone_brick_stairs   a block's states and their allowed values
  blocks stairs              block ids containing the text
  item bow | items sword     item ids containing the text
  entity zombie              entity ids containing the text
  effect speed               effect ids containing the text
  enchant sharp              enchantment ids containing the text
  cmd fill                   console command syntax (all overloads)
  mob skeleton               fight numbers for a vanilla mob (HP, speed, how far it notices players)
  recipe M8 | recipe list    one mechanic's recipe from docs/worldbuilding/03-mechanics.md (code included)

Names may be given with or without "minecraft:". Text search ignores case.`;

const need = (f) => {
  const p = join(REF, f);
  if (!existsSync(p)) {
    console.error(`missing ${p} - run tools/worldkit/fetch-reference.sh first`);
    process.exit(2);
  }
  return p;
};
const json = (f) => JSON.parse(readFileSync(need(f), "utf8"));
const bare = (s) => s.replace(/^minecraft:/, "");
const out = (lines, max = 200) => {
  const arr = Array.isArray(lines) ? lines : [lines];
  console.log(arr.slice(0, max).join("\n"));
  if (arr.length > max) console.log(`... ${arr.length - max} more (be more specific)`);
};

// ── Script API (.d.ts) ──────────────────────────────────────────────────────
function loadApi() {
  const dir = need("api");
  const decls = new Map(); // name -> { kind, header, doc, members: [{name, sig, doc}], file }
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".d.ts"))) {
    const lines = readFileSync(join(dir, f), "utf8").split(/\r?\n/);
    let doc = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/^\/\*\*/.test(l)) {
        doc = [];
        while (i < lines.length && !lines[i].includes("*/")) doc.push(lines[i++]);
        doc.push(lines[i]);
        continue;
      }
      const m = /^export (?:declare )?(class|interface|enum|type|function|const|abstract class) (\w+)/.exec(l);
      if (!m) {
        if (l.trim() && !l.startsWith(" ")) doc = [];
        continue;
      }
      const d = { kind: m[1], name: m[2], header: l.replace(/\s*\{\s*$/, ""), doc: cleanDoc(doc), members: [], file: f };
      doc = [];
      if (/\{\s*$/.test(l)) {
        let mdoc = [];
        for (i++; i < lines.length && lines[i] !== "}"; i++) {
          const ml = lines[i];
          if (/^\s{4}\/\*\*/.test(ml)) {
            mdoc = [];
            while (i < lines.length && !lines[i].includes("*/")) mdoc.push(lines[i++]);
            mdoc.push(lines[i]);
            continue;
          }
          const mm = /^\s{4}(?:readonly |static |private |protected )*(\w+)\??(?:<[^>(]*(?:<[^>]*>[^>(]*)*>)?(?:\(|:|\s=|,|$)/.exec(ml);
          if (!mm) continue;
          let sig = ml.trim();
          const open = () => (sig.match(/\(/g) ?? []).length - (sig.match(/\)/g) ?? []).length;
          while ((open() > 0 || !/[;,]\s*$/.test(sig)) && i + 1 < lines.length && /^\s{4}\S/.test(lines[i + 1]) === false) sig += " " + lines[++i].trim();
          while (open() > 0 && i + 1 < lines.length) sig += " " + lines[++i].trim();
          sig = sig.replace(/\(\s+/g, "(").replace(/,\s*\)/g, ")");
          d.members.push({ name: mm[1], sig, doc: cleanDoc(mdoc) });
          mdoc = [];
        }
      }
      decls.set(d.name, d);
    }
  }
  return decls;
}
const FULL = process.argv.includes("--full");
function cleanDoc(doc) {
  const lines = doc
    .map((l) => l.replace(/^\s*\/\*\*\s?|\s*\*\/\s*$|^\s*\*\s?/g, "").trimEnd());
  if (!FULL) {
    const k = lines.findIndex((l) => l.startsWith("@example"));
    if (k >= 0) lines.splice(k, lines.length, "(examples hidden; add --full to see them)");
  }
  return lines
    .filter((l, i, a) => l || (i > 0 && a[i - 1]))
    .filter((l) => !/^@(remarks|seeExample)\s*$/.test(l));
}
const summary = (doc) => (doc.find((l) => l && !l.startsWith("@")) ?? "").slice(0, 110);

function api(arg) {
  const decls = loadApi();
  const [name, member] = arg.split(".");
  let d = decls.get(name);
  if (!d) return out(`no API declaration "${name}". Try: api-search ${name}`);
  if (!member) {
    const lines = [`${d.header}    (${d.file})`];
    const s = summary(d.doc);
    if (s) lines.push(`  ${s}`);
    for (const m of d.members) lines.push(`  ${m.sig}${summary(m.doc) ? `   // ${summary(m.doc)}` : ""}`);
    const ext = /extends (\w+)/.exec(d.header);
    if (ext) lines.push(`  (also everything from ${ext[1]}: api ${ext[1]})`);
    return out(lines, 400);
  }
  // look in the class, then its parents
  while (d) {
    const ms = d.members.filter((m) => m.name === member);
    if (ms.length) {
      const lines = [];
      for (const m of ms) lines.push(`${d.name}.${m.name}`, ...m.doc.map((l) => `  ${l}`), `  ${m.sig}`, "");
      return out(lines, 400);
    }
    const ext = /extends (\w+)/.exec(d.header);
    d = ext ? decls.get(ext[1]) : undefined;
  }
  out(`no member "${member}" in ${name} or its parents. Try: api ${name}`);
}
function apiSearch(text) {
  const t = text.toLowerCase();
  const lines = [];
  for (const d of loadApi().values()) {
    if (d.name.toLowerCase().includes(t)) lines.push(`${d.kind} ${d.name}`);
    for (const m of d.members) if (m.name.toLowerCase().includes(t)) lines.push(`${d.name}.${m.name}`);
  }
  out(lines.length ? [...new Set(lines)] : `nothing matches "${text}"`);
}

// ── Vanilla data ────────────────────────────────────────────────────────────
function block(name) {
  const data = json("vanilla/mojang-blocks.json");
  const id = "minecraft:" + bare(name);
  const b = data.data_items.find((x) => x.name === id);
  if (!b) return out(`no block ${id}. Try: blocks ${bare(name)}`);
  const props = new Map(data.block_properties.map((p) => [p.name, p]));
  const lines = [id];
  if (!b.properties?.length) lines.push("  (no states)");
  for (const { name: pn } of b.properties ?? []) {
    const p = props.get(pn);
    const vals = (p?.values ?? []).map((v) => JSON.stringify(v.value));
    lines.push(`  ${pn} (${p?.type ?? "?"}): ${vals.length > 16 ? `${vals[0]}..${vals[vals.length - 1]}` : vals.join(" | ")}`);
  }
  lines.push("", 'Script:  BlockPermutation.resolve("' + id + '", { state: value })');
  lines.push('Command: setblock x y z ' + bare(id) + ' ["state"=value]');
  if ((b.properties ?? []).some((p) => p.name === "weirdo_direction")) lines.push("weirdo_direction (stairs): 0 = high side east, 1 = west, 2 = south, 3 = north (you walk up towards that side)");
  out(lines);
}
function ids(file, text) {
  const t = bare(text).toLowerCase();
  const list = json(file).data_items.map((x) => x.name).filter((n) => n.toLowerCase().includes(t));
  out(list.length ? list : `nothing matches "${text}"`);
}
function cmd(name) {
  const data = json("vanilla/mojang-commands.json");
  const c = data.commands.find((x) => x.name === name.replace(/^\//, "") || (x.aliases ?? []).some((a) => a.name === name));
  if (!c) return out(`no command "${name}"`);
  const enums = new Map(data.command_enums.map((e) => [e.name.toLowerCase(), e.values.map((v) => v.value)]));
  const lines = [`/${c.name} — ${c.description}`, `  works from the server console (cheats setting does not matter there)`];
  for (const o of c.overloads) {
    const ps = o.params.map((p) => {
      const tn = p.type?.name ?? "?";
      const ev = enums.get(tn.toLowerCase());
      const type = ev && ev.length <= 12 ? ev.join("|") : tn.toLowerCase();
      return p.is_optional ? `[${p.name}: ${type}]` : `<${p.name}: ${type}>`;
    });
    lines.push(`  ${c.name} ${ps.join(" ")}`);
  }
  out(lines);
}
function mob(name) {
  const md = readFileSync(need("mobs.md"), "utf8").split("\n");
  const head = md.filter((l) => l.startsWith("| Mob") || l.startsWith("|---"));
  const rows = md.filter((l) => l.startsWith(`| ${bare(name)}`));
  out(rows.length ? [...head, ...rows] : `no mob "${name}" in mobs.md (only fight mobs are listed)`);
}

// ── Mechanic recipes (03-mechanics.md) ──────────────────────────────────────
function recipe(name) {
  const text = readFileSync(join(REF, "..", "03-mechanics.md"), "utf8");
  const parts = text.split(/^### /m).slice(1);
  if (!name || name === "list") {
    out(parts.map((p) => p.split("\n")[0]));
    return;
  }
  const key = name.toUpperCase().replace(/^M?(\d+)$/, "M$1");
  const hit = parts.find((p) => p.startsWith(key + " ")) ?? parts.find((p) => p.toLowerCase().includes(name.toLowerCase()));
  if (!hit) return out(`no recipe "${name}" - try: lookup.mjs recipe list`);
  console.log("### " + hit.split(/^## /m)[0].trimEnd());
}

const [what, ...rest] = process.argv.slice(2).filter((a) => a !== "--full");
const arg = rest.join(" ");
const table = {
  api: () => api(arg),
  "api-search": () => apiSearch(arg),
  block: () => block(arg),
  blocks: () => ids("vanilla/mojang-blocks.json", arg),
  item: () => ids("vanilla/mojang-items.json", arg),
  items: () => ids("vanilla/mojang-items.json", arg),
  entity: () => ids("vanilla/mojang-entities.json", arg),
  effect: () => ids("vanilla/mojang-effects.json", arg),
  enchant: () => ids("vanilla/mojang-enchantments.json", arg),
  cmd: () => cmd(arg),
  mob: () => mob(arg),
  recipe: () => recipe(arg),
};
if (!what || what === "help" || !table[what] || (!arg && what !== "help")) out(HELP);
else table[what]();
