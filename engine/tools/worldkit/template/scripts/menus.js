// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// NPC conversations (story.js TALK, step choices, side quests) and the journal menu.
import { system } from "@minecraft/server";
import { ActionFormData, MessageFormData } from "@minecraft/server-ui";
import * as geo from "./geo.js";
import { CHAPTERS, NPCS, CAMPS } from "./story.js";
import * as C from "./campaign.js";
import { showForm, everyone, dist2, getP, sound, title } from "./util.js";

const busy = new Set();
async function guarded(player, fn) {
  if (busy.has(player.id)) return;
  busy.add(player.id);
  try {
    await fn();
  } finally {
    busy.delete(player.id);
  }
}

// ── NPCs ────────────────────────────────────────────────────────────────────
export function openNpc(player, npc) {
  if (!NPCS[npc]) return;
  return guarded(player, () => npcMenu(player, npc));
}
/** What an NPC says now: TALK[npc]["ch.st"], else "ch.*" for the whole chapter, else "*". */
export function talkEntry(npc) {
  const lines = C.TALK[npc] ?? {};
  const s = C.step();
  const key = C.stepKey();
  const isTalkStep = s?.type === "talk" && s.npc === npc;
  if (C.state().done) return lines.done ?? lines["*"] ?? { text: "..." };
  return (isTalkStep ? lines[key] : lines[key] ?? lines[`${C.state().ch}.*`] ?? lines["*"]) ?? lines["*"] ?? { text: "..." };
}

async function npcMenu(player, npc) {
  const S = C.state();
  const s = C.step();
  const isTalkStep = s?.type === "talk" && s.npc === npc;
  const entry = talkEntry(npc);
  const form = new ActionFormData().title(NPCS[npc].name).body(entry.text);
  const actions = [];
  if (isTalkStep) {
    const choices = s.choices ?? [{ button: entry.button ?? "Продолжить" }];
    choices.forEach((c, i) => {
      form.button(`§l${c.button}`);
      actions.push(() => {
        if (C.completeTalk(player, npc, i)) sound(player, "random.orb", 1.3);
      });
    });
  }
  for (const q of C.SIDE) {
    if (q.giver !== npc || q.land > S.unlocked) continue;
    const st = C.sideOf(q.id).s;
    if (st === "done") {
      form.button(`§2Выполнено: ${q.title}`);
      actions.push(() => sideDetail(player, q));
    } else if (st === "active") {
      form.button(`§3${q.title} ${C.sideProgress(q)}/${C.sideTotal(q)}`);
      actions.push(() => sideDetail(player, q));
    } else {
      form.button(`§9[!] Просьба: ${q.title}`);
      actions.push(() => sideOffer(player, q));
    }
  }
  form.button("До встречи");
  actions.push(null);
  const res = await showForm(player, form);
  if (!res || res.canceled) return;
  const act = actions[res.selection];
  if (act) await act();
}

async function sideOffer(player, q) {
  const f = new MessageFormData().title(q.title).body(`${q.text}\n\n§7Награду получит каждый в отряде.`).button1("§aВозьмёмся!").button2("Не сейчас");
  const res = await showForm(player, f);
  if (res && !res.canceled && res.selection === 0) C.acceptSide(q.id);
}
async function sideDetail(player, q) {
  const st = C.sideOf(q.id).s;
  const body = `${q.text}\n\n${st === "done" ? "§aЗадание выполнено!" : `§7Прогресс: §f${C.sideProgress(q)}/${C.sideTotal(q)}`}`;
  await showForm(player, new ActionFormData().title(q.title).body(body).button("Понятно"));
}

// ── Journal ─────────────────────────────────────────────────────────────────
const cooldown = new Map();
export function openJournal(player) {
  return guarded(player, () => journal(player));
}
function dirWord(from, to) {
  const a = (Math.atan2(to.z - from.z, to.x - from.x) * 180) / Math.PI; // 0 = east, 90 = south
  const names = ["на восток", "на юго-восток", "на юг", "на юго-запад", "на запад", "на северо-запад", "на север", "на северо-восток"];
  return names[((Math.round(a / 45) % 8) + 8) % 8];
}
const HELP =
  "§6Как играть§r\n\n" +
  "§e»§r Главная цель — сверху справа и над панелью предметов. §6Жёлтая§r метка на локаторе вверху экрана ведёт к ней, §bголубая§r — к ближайшему дополнительному заданию. Друзья тоже видны на локаторе.\n\n" +
  "§e»§r Дневник (компас): задания, где весь отряд, карта земель, возвращение в лагерь.\n\n" +
  "§e»§r Чтобы пройти в следующую землю, выполните её главное задание — тогда откроются ворота.\n\n" +
  "§e»§r В лагерях вы возрождаетесь и лечитесь. Вещи после смерти не теряются.";

async function journal(player) {
  const S = C.state();
  const s = C.step();
  const p = player.location;
  let body = "";
  if (S.done) body = `${C.WORLD.victory?.title ?? "§a§lПобеда!"}§r\n${C.WORLD.victory?.text ?? ""}`;
  else if (s) {
    body = `§6${C.chapter().title}§r\n\n§e» ${s.text}${C.stepProgress() ? ` §f(${C.stepProgress().trim()})` : ""}§r`;
    const t = C.mainTarget(p);
    if (t) body += `\n§7Цель: ${Math.round(dist2(p, t))} бл. ${dirWord(p, t)}`;
  }
  const f = new ActionFormData().title(C.JOURNAL.name).body(body);
  const acts = [];
  const add = (label, fn) => {
    f.button(label);
    acts.push(fn);
  };
  add("Задания", () => questsMenu(player));
  add("Отряд", () => partyMenu(player));
  add("Карта земель", () => mapMenu(player));
  add("Вернуться в лагерь", () => backToCamp(player));
  add("Как играть", () => showForm(player, new ActionFormData().title("Как играть").body(C.WORLD.help ?? HELP).button("Понятно")));
  add("§cНачать заново", () => confirmReset(player));
  const res = await showForm(player, f);
  if (!res || res.canceled) return;
  await acts[res.selection]?.();
}

async function questsMenu(player) {
  const S = C.state();
  let body = "§6Главный путь§r\n";
  CHAPTERS.forEach((ch, i) => {
    const mark = S.done || i < S.ch ? "§a[пройдено]" : i === S.ch && S.started ? "§e[сейчас]" : "§8[впереди]";
    body += `${mark} §f${ch.title}\n`;
  });
  body += "\n§bДополнительные задания§r\n";
  let any = false;
  for (const q of C.SIDE) {
    if (q.land > S.unlocked) continue;
    const st = C.sideOf(q.id).s;
    any = true;
    if (st === "done") body += `§a[готово] §7${q.title}\n`;
    else if (st === "active") body += `§b[в пути] §f${q.title} §7${C.sideProgress(q)}/${C.sideTotal(q)}\n§8   ${q.text}\n`;
    else body += `§8[?] ${q.title} — спросите у ${NPCS[q.giver]?.name ?? "жителей"}§8\n`;
  }
  if (!any) body += "§7Пока нет.";
  await showForm(player, new ActionFormData().title("Задания").body(body).button("Назад"));
}

async function partyMenu(player) {
  let body = "";
  for (const p of everyone()) {
    const hp = p.getComponent("minecraft:health");
    const d = p.id === player.id ? "это ты" : `${Math.round(dist2(player.location, p.location))} бл. ${dirWord(player.location, p.location)}`;
    body += `§6${p.name}§r — ${geo.landName(geo.zoneAt(p.location.x))} §7(${d})\n`;
    if (hp) body += `   §c${Math.ceil(hp.currentValue)}/${hp.effectiveMax} здоровья\n`;
  }
  await showForm(player, new ActionFormData().title("Отряд").body(body).button("Назад"));
}

async function mapMenu(player) {
  const S = C.state();
  let body = "§7Путь лежит на восток, земля за землёй.\n\n";
  geo.LANDS.forEach((L, i) => {
    const mark = S.done || i < S.unlocked ? "§a[пройдена]" : i === S.unlocked ? "§e[сейчас]" : "§8[закрыта]";
    const here = everyone().filter((p) => geo.zoneAt(p.location.x) === i).map((p) => p.name);
    body += `${mark} §f${L.name}§r`;
    const camp = CAMPS.find((c) => c.land === i);
    if (camp) body += `\n   §7Лагерь: ${camp.name}`;
    if (here.length) body += `\n   §6Здесь: ${here.join(", ")}`;
    body += "\n";
  });
  body += "\n§7Метки на локаторе вверху экрана: §6жёлтая§7 — главная цель, §bголубая§7 — доп. задание, остальные — друзья.";
  await showForm(player, new ActionFormData().title("Карта земель").body(body).button("Назад"));
}

function backToCamp(player) {
  const last = cooldown.get(player.id) ?? 0;
  if (system.currentTick - last < 20 * 60) {
    player.sendMessage(`§7Можно раз в минуту. Подождите ещё ${Math.ceil((20 * 60 - (system.currentTick - last)) / 20)} с.`);
    return;
  }
  cooldown.set(player.id, system.currentTick);
  const camp = CAMPS[Math.min(getP(player).camp ?? 0, C.state().unlocked)];
  player.teleport(camp.pos, { dimension: player.dimension });
  title(player, " ", `§a${camp.name}`, 40);
}

async function confirmReset(player) {
  const f = new MessageFormData()
    .title("Начать заново?")
    .body("Всё приключение начнётся с самого начала §cдля всех игроков§r: прогресс, задания и вещи сбросятся.\n\nПродолжить?")
    .button1("§cДа, заново")
    .button2("Отмена");
  const res = await showForm(player, f);
  if (res && !res.canceled && res.selection === 0) await C.resetCampaign(player);
}
