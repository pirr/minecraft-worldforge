// CONTENT: the whole story as data (docs/worldbuilding/05-story-data.md). No game imports.
// Everything below is a SAMPLE: replace every text, NPC, fight and chapter with yours. Sample texts
// are marked with the Russian word for "sample"; lint fails until none is left.
import { site, SITES } from "./geo.js";

// ── The world ───────────────────────────────────────────────────────────────
export const WORLD = {
  title: "§6§lОбразец", // sidebar title
  intro: ["§6§lОбразец", "§7Поговори с §6Проводником§7 у костра. Дневник (компас) — задания и карта."],
  victory: { title: "§6§lПобеда!", sub: "§eОбразец пройден", text: "§6Лесной дух успокоился, и лес снова поёт. §fВы прошли образец!" },
  // help: "§6Как играть§r\n\n..." (optional: the journal's help page; a good default is built in)
};
export const JOURNAL = { id: "compass", name: "§6Дневник", lore: ["§7Используй: задания, отряд, карта."] };

// ── Gear ────────────────────────────────────────────────────────────────────
// Item spec: { id, n, name, lore: [...], ench: [["sharpness", 1]], keep: true, lock: true }
export const KIT = {
  armor: [["Head", "leather_helmet"], ["Chest", "leather_chestplate"], ["Legs", "leather_leggings"], ["Feet", "leather_boots"]],
  items: [
    { id: "stone_sword", name: "§fМеч путника" },
    { id: "bow", name: "§fЛук путника", ench: [["infinity", 1]] },
    { id: "arrow", n: 1 },
    { id: "bread", n: 16 },
  ],
};
// Rewards: a step with reward: "<key>" gives REWARDS[key] to everyone; "win" is given at the end.
export const REWARDS = {
  ch1: { armor: [["Head", "chainmail_helmet"], ["Chest", "chainmail_chestplate"]], items: [{ id: "iron_sword", name: "§bМеч образца" }, { id: "cooked_beef", n: 8 }] },
  win: { items: [{ id: "diamond_sword", name: "§6Клинок образца", ench: [["sharpness", 2]] }] },
};

// ── People ──────────────────────────────────────────────────────────────────
// pos: where they stand (site(id, dx, dz) = dx/dz blocks from the site centre); yaw 0 = facing south.
export const NPCS = {
  guide: { name: "§6Проводник (образец)", pos: site("camp0", 3, 4), yaw: 0 },
  owl: { name: "§2Старая Сова (образец)", pos: site("camp1", 3, 4), yaw: 0, type: "parrot" }, // who the character is (05)
};
// One camp per land, in land order: respawn point, healing, weapons handed back. r: its radius.
export const CAMPS = [
  { land: 0, name: "Лагерь у дороги", pos: site("camp0", 0, 4), r: 9 },
  { land: 1, name: "Лесной привал", pos: site("camp1", 0, 4), r: 9 },
];

// ── Fights (07-fights.md) ───────────────────────────────────────────────────
// trigger: "step" (the main step is this fight and someone comes near), "auto" (anyone near),
//          "side" (its side quest was taken and someone comes near), "manual" (startFight(id)).
// center/spawns: [x, z]; radius: how near "near" is; count grows with the number of players.
const ring = (x, z, r, n) => Array.from({ length: n }, (_, i) => [x + r * Math.cos((i / n) * 2 * Math.PI), z + r * Math.sin((i / n) * 2 * Math.PI)]);
const B = SITES.bells;
const N = SITES.nest;
const V = SITES.grove;
export const FIGHTS = {
  shadows: {
    land: 0, trigger: "step", center: [B.x, B.z], radius: 16,
    spawns: ring(B.x, B.z, 6, 6),
    waves: [[{ type: "zombie", count: 2, name: "§7Тень" }], [{ type: "zombie", count: 2, name: "§7Тень" }, { type: "skeleton", count: 1, name: "§7Тень-лучник" }]],
    after: "§aТени рассеялись! §7Колокола звенят над лугом.",
  },
  nest: {
    land: 1, trigger: "side", center: [N.x, N.z], radius: 10,
    spawns: ring(N.x, N.z, 4, 4),
    waves: [[{ type: "spider", count: 2 }]],
  },
  spirit: {
    land: 1, trigger: "step", center: [V.x, V.z], radius: 13, arena: { barrier: "groveArena", entry: [V.x, V.z - 9], r: 12 },
    spawns: ring(V.x, V.z, 6, 5),
    boss: {
      type: "witch", name: "§5Лесной дух (образец)", hp: 6, at: [V.x, V.z + 5],
      phases: [{ at: 0.5, msg: "Дух зовёт пауков!", adds: [{ type: "spider", count: 2 }] }],
    },
  },
};

// ── The main story: one chapter per land ────────────────────────────────────
// Step types:
//   talk   { npc }                    the NPC's button; with choices: [{ button, wrong?, flag?, after? }]
//   reach  { camp }                   a player comes into that camp
//   fight  { fight }                  the fight is won
//   flag   { flag, mechanic, at: [x, z] }  mechanics.js calls setFlag(flag); `at` is where the mark
//                                    points; mechanic: "M2" (catalog) or "custom: <what players do>"
// Every step: short (<= 8 words, sidebar), text (what to do and where). Optional: reward: "<key>",
// gate: i (opens the gate after land i), barrier: "<id>" (opens it), after: "message when done".
// Every chapter: twist: what changes in the middle of the region and which step or mechanic does it
// (lint requires it). Directions: north = -z, south = +z, east = +x.
export const CHAPTERS = [
  {
    land: 0,
    title: "Глава 1: Луг (образец)",
    twist: "the bells wake the Shadows: ringing the third bell starts the fight in the yard (step 0.2)",
    steps: [
      { type: "talk", npc: "guide", short: "Поговори с Проводником", text: "Поговори с Проводником у костра в лагере." },
      { type: "flag", flag: "bells", mechanic: "custom: ring every bell (buttons, any order)", at: [B.x, B.z], short: "Позвони в три колокола", text: "Позвоните в три колокола во дворе к югу от дороги: кнопки на столбах." },
      { type: "fight", fight: "shadows", short: "Прогони Теней", text: "Звон разбудил Теней! Прогоните их со двора.", reward: "ch1", gate: 0 },
    ],
  },
  {
    land: 1,
    title: "Глава 2: Лес (образец)",
    twist: "the singing stones wake the Forest Spirit, and the grove closes behind the party (arena, step 1.3)",
    steps: [
      { type: "reach", camp: 1, short: "Иди к Лесному привалу", text: "Пройдите ворота и мост к Лесному привалу." },
      {
        type: "talk", npc: "owl", short: "Ответь на загадку Совы", text: "Старая Сова пустит дальше того, кто ответит на загадку.",
        choices: [{ button: "Огонь", wrong: "§2Сова:§f «Нет. Огонь боится воды...»" }, { button: "Эхо", after: "§2Сова:§f «Верно! Камни ждут вас к северу.»" }, { button: "Ветер", wrong: "§2Сова:§f «Нет. Ветер не отвечает...»" }],
      },
      { type: "flag", flag: "stones", mechanic: "M2", at: [SITES.stones.x, SITES.stones.z], short: "Встаньте на два камня", text: "К северу от дороги — два камня с плитами. Встаньте на обе плиты одновременно." },
      { type: "fight", fight: "spirit", short: "Успокой Лесного духа", text: "В роще к югу от дороги проснулся Лесной дух. Победите его!" },
    ],
  },
];

// ── Side quests ─────────────────────────────────────────────────────────────
// type: collect { set, n, item, found?: [texts] } (MARKERS of that set), kill { mobs, n },
//       fight { fight }, flag { flag, at? }. giver: the NPC who offers it; land: where it is.
export const SIDE = [
  { id: "hay", land: 0, giver: "guide", type: "collect", set: "hay", n: 3, item: "Сноп", title: "Сено для лагеря", text: "Найдите 3 снопа сена на лугу.", reward: [{ id: "golden_apple", n: 1 }] },
  { id: "nest", land: 1, giver: "owl", type: "fight", fight: "nest", title: "Паучье гнездо", text: "Пауки свили гнездо к югу от привала. Прогоните их!", reward: [{ id: "bow", name: "§aЛук Совы", ench: [["power", 1], ["infinity", 1]] }] },
];

// ── Dialogue ────────────────────────────────────────────────────────────────
// TALK[npc]["<chapter>.<step>"] while that step is active; "<chapter>.*" for the rest of a chapter;
// "*" any other time; "done" after the victory. Talk steps use their own key; `button` is the
// button text (steps with choices use the choice buttons).
export const TALK = {
  guide: {
    "0.0": { text: "Это §6образец§r мира. Здесь всё настоящее, но коротко.\n\nВо дворе к югу от дороги — три колокола. Позвоните во все три!", button: "Идём!" },
    "0.1": { text: "Колокола во дворе к югу от дороги. Кнопки — на столбах." },
    "*": { text: "Ворота на восток открыты. В лесу вас ждёт Старая Сова." },
  },
  owl: {
    "1.1": { text: "Угу... Ответьте мне: §eбез рта и без языка, а на любом языке отвечает.§r Что это?" },
    "1.*": { text: "Камни к северу от дороги. Плиты нужно нажать вместе." },
    "*": { text: "Угу." },
  },
};
