// The clean world template (tools/worldkit/template) and how a world is made from it.
//   node tools/worldkit/template.mjs addon/<id>_bp <id> "<Name>" <prefix>   (new-world.sh runs it)
//   node tools/worldkit/template.mjs --upgrade addon/<id>_bp                (upgrade.sh runs it)
//
// The template has two kinds of script files:
//   ENGINE  (main, util, noise, styles, geo, build, gen, campaign, combat, menus, debug, hooks):
//           copied as they are, only the prefix and the name filled in. Never edited in a world:
//           lint compares them with the template and fails on any difference.
//   CONTENT (map, structures, story, mechanics): a small working sample to replace.
//           fixes.js: the bench's repairs (autofix.mjs) - content too, so upgrade keeps it; a pack made before it gets an empty one.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

export const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "template");
export const CONTENT_FILES = ["map.js", "structures.js", "story.js", "mechanics.js", "fixes.js"];
export const ENGINE_FILES = readdirSync(join(TEMPLATE, "scripts")).filter((f) => f.endsWith(".js") && !CONTENT_FILES.includes(f)).sort();

/** The template text with a world's prefix, name and id filled in. */
export function render(text, { p, name, id }) {
  return text
    .replace(/\btpl([:_])/g, `${p}$1`)
    .replace(/PFX = "tpl"/g, `PFX = "${p}"`)
    .replace(/TEMPLATE_NAME/g, name)
    .replace(/TEMPLATE_ID/g, id);
}
/** What an engine file of a world made with (p, name, id) must contain. */
export const engineText = (f, vars) => render(readFileSync(join(TEMPLATE, "scripts", f), "utf8"), vars);

function make(dst, id, name, p) {
  if (existsSync(dst)) throw new Error(`${dst} already exists`);
  const vars = { p, name, id };
  mkdirSync(join(dst, "scripts"), { recursive: true });
  mkdirSync(join(dst, "dialogue"), { recursive: true });
  for (const f of readdirSync(join(TEMPLATE, "scripts"))) writeFileSync(join(dst, "scripts", f), render(readFileSync(join(TEMPLATE, "scripts", f), "utf8"), vars));
  writeFileSync(join(dst, "dialogue", `${id}.json`), render(readFileSync(join(TEMPLATE, "dialogue/world.json"), "utf8"), vars));
  const m = render(readFileSync(join(TEMPLATE, "manifest.json"), "utf8"), vars)
    .replace("UUID_HEADER", randomUUID())
    .replace("UUID_DATA", randomUUID())
    .replace("UUID_SCRIPT", randomUUID());
  writeFileSync(join(dst, "manifest.json"), m);
}

/** The prefix, name and id a pack was made with (from util.js, manifest.json, the folder name). */
export function varsOf(pack) {
  const util = readFileSync(join(pack, "scripts/util.js"), "utf8");
  const p = /export const PFX = "(\w+)"/.exec(util)?.[1];
  const name = JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8")).header?.name;
  const id = basename(resolve(pack)).replace(/_bp$/, "");
  if (!p || !name) throw new Error(`${pack} was not made from the template (no PFX in util.js or no name in manifest.json)`);
  return { p, name, id };
}
/** Rewrites the engine files of a pack from the current template; content files stay as they are. */
export function upgrade(pack) {
  const vars = varsOf(pack);
  const changed = [];
  if (!existsSync(join(pack, "scripts/fixes.js"))) { writeFileSync(join(pack, "scripts/fixes.js"), readFileSync(join(TEMPLATE, "scripts/fixes.js"), "utf8")); changed.push("fixes.js (new)"); }
  for (const f of ENGINE_FILES) {
    const want = engineText(f, vars);
    const path = join(pack, "scripts", f);
    if (!existsSync(path) || readFileSync(path, "utf8") !== want) {
      writeFileSync(path, want);
      changed.push(f);
    }
  }
  return changed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "--upgrade") {
    try {
      const changed = upgrade(process.argv[3]);
      console.log(changed.length ? `engine files rewritten from the template: ${changed.join(", ")} (content files untouched)` : "engine already equals the template");
    } catch (e) {
      console.error(`upgrade: ${e.message}`);
      process.exit(1);
    }
    process.exit(0);
  }
  const [dst, id, name, p] = process.argv.slice(2);
  if (!dst || !id || !name || !/^[a-z]{2,4}$/.test(p ?? "")) {
    console.error('usage: node tools/worldkit/template.mjs addon/<id>_bp <id> "<Name>" <prefix>');
    process.exit(2);
  }
  try {
    make(dst, id, name, p);
  } catch (e) {
    console.error(`template: ${e.message}`);
    process.exit(1);
  }
  console.log(`template: ${dst} made from tools/worldkit/template (engine: ${ENGINE_FILES.length} files, content: ${CONTENT_FILES.join(", ")})`);
}
