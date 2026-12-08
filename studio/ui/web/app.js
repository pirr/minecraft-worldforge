// Мастерская миров — web UI. Talks only to the HTTP API (/api/...): no logic about files or scripts here.
"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const view = () => $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const gb = (mb) => (mb / 1024).toFixed(1) + " ГБ";
const deg = (t) => (t == null ? "—" : Math.round(t) + "°C");
// temperature level for colouring: CPU (Ryzen Tctl) and GPU have different comfortable ranges
const tempCls = (t, warm, hot) => (t == null ? "" : t >= hot ? "bad" : t >= warm ? "warn" : "");
const fmtTime = (t) => (t ? new Date(t * 1000).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const STATE_RU = { queued: "в очереди", running: "идёт", done: "готово", failed: "ошибка", stopped: "остановлено" };
const KIND_RU = { sheet: "лист", build: "сборка", play: "игровой сервер", bench: "другое задание" };
const SRC_RU = { tale: "сказка", story: "свой рассказ", book: "книга" };

// ── API ──
class ApiError extends Error {
  constructor(status, body) { super(body.message || body.detail || `HTTP ${status}`); this.status = status; this.body = body; }
}
async function api(path, opts = {}) {
  const init = { method: opts.method || "GET", headers: {} };
  if (opts.body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(opts.body); }
  const r = await fetch("/api" + path, init);
  let body = {};
  try { body = await r.json(); } catch (_) { /* empty */ }
  if (!r.ok) {
    if (Array.isArray(body.detail)) body.message = "Неверный запрос: " + body.detail.map((d) => d.loc.slice(-1)[0] + " — " + d.msg).join("; ");
    throw new ApiError(r.status, body);
  }
  return body;
}

// POST that may be refused with a question (low memory, players online): asks the person and retries with the flag
async function postAsk(path, body) {
  try {
    return await api(path, { method: "POST", body });
  } catch (e) {
    const code = e.body && e.body.error;
    if (code === "low_memory" && !body.force && confirm(e.message + "\n\nЗапустить всё равно?")) return postAsk(path, { ...body, force: true });
    if ((code === "players_online" || code === "players_unknown") && !body.confirm && confirm(e.message)) return postAsk(path, { ...body, confirm: true });
    throw e;
  }
}

let toastTimer;
function toast(msg, bad = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = "toast" + (bad ? " bad" : ""); t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), bad ? 9000 : 4000);
}
const fail = (e) => toast(e.message || String(e), true);

// ── status strip (polled every 3 s; the backend caches it) ──
let lastStatus = null;
async function pollStatus() {
  try {
    lastStatus = await api("/status");
    renderStrip(lastStatus);
    if (route().page === "status") renderStatusPage(lastStatus);
    if (route().page === "jobs") renderHostNow(lastStatus);
    if ($("#expbox")) $("#expbox").innerHTML = experimentCard(await api("/experiment").catch(() => null));
  } catch (e) {
    $("#strip").innerHTML = `<span class="pill bad">нет связи с хостом: ${esc(e.message)}</span>`;
  }
}
function renderStrip(s) {
  const pills = [];
  if (s.busy_reason) pills.push(`<span class="pill warn" title="${esc(s.busy_reason)}">занято</span>`);
  else pills.push(`<span class="pill ok">свободно</span>`);
  pills.push(`<span class="pill">модель: ${esc(s.strata.state || "?")}</span>`);
  const memCls = s.mem_available_mb < 2500 ? "bad" : s.mem_available_mb < 8000 ? "warn" : "";
  pills.push(`<span class="pill ${memCls}">память ${gb(s.mem_available_mb)} своб.</span>`);
  if (s.cpu) pills.push(`<span class="pill ${tempCls(s.cpu.temp_c, 80, 90)}">CPU ${s.cpu.util_pct ?? "…"}% · ${deg(s.cpu.temp_c)}</span>`);
  if (s.gpu) pills.push(`<span class="pill ${tempCls(s.gpu.temp_c, 78, 85)}">GPU ${s.gpu.util_pct}% · ${gb(s.gpu.used_mb)} · ${deg(s.gpu.temp_c)}</span>`);
  pills.push(`<span class="pill ${s.play.running ? "ok" : ""}">сервер ${s.play.running ? "играет: " + esc(s.play.world_id) : "выкл"}</span>`);
  $("#strip").innerHTML = pills.join("");
}

// ── router ──
function route() {
  const h = location.hash.replace(/^#\/?/, "");
  const [page, ...rest] = h.split("/");
  return { page: page || "status", arg: rest.map(decodeURIComponent).join("/") };
}
let cleanup = null;
async function navigate() {
  if (cleanup) { cleanup(); cleanup = null; }
  const { page, arg } = route();
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", a.dataset.nav === page || (page === "sheet" && a.dataset.nav === "sheets") || (page === "world" && a.dataset.nav === "worlds") || (page === "job" && a.dataset.nav === "jobs")));
  const pages = { status: pageStatus, sheets: pageSheets, sheet: pageSheet, new: pageNew, build: pageBuild, job: pageJob, jobs: pageJobs, worlds: pageWorlds, world: pageWorld };
  try {
    await (pages[page] || pageStatus)(arg);
  } catch (e) {
    view().innerHTML = `<div class="notice bad">${esc(e.message)}</div>`;
  }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", navigate);

// ── pages ──
function pageStatus() {
  view().innerHTML = `<h1>Состояние</h1><div id="st"><p class="muted">Загрузка…</p></div>`;
  if (lastStatus) renderStatusPage(lastStatus);
  pollStatus();
}
function jobLine(j) {
  const what = j.kind === "build" ? `мир <b>${esc(j.params.world_id)}</b> из листа ${esc(j.params.sheet)}`
    : j.kind === "sheet" ? `лист <b>${esc(j.params.name)}</b> (${SRC_RU[j.params.source] || ""})`
    : `сервер: ${esc(j.params.run)}`;
  return `<tr class="click" onclick="location.hash='#/job/${j.id}'"><td>${KIND_RU[j.kind]}</td><td>${what}</td>
    <td><span class="badge ${j.state}">${STATE_RU[j.state]}</span> ${esc(j.result || "")}</td><td class="muted">${fmtTime(j.created)}</td></tr>`;
}
function renderStatusPage(s) {
  const box = $("#st");
  if (!box) return;
  const units = s.units.length
    ? `<table><tr><th>Юнит</th><th>Что</th></tr>${s.units.map((u) => `<tr><td class="mono">${esc(u.name)}</td><td>${KIND_RU[u.kind]}${u.run_dir ? ` <a class="mono" href="#/world/${encodeURIComponent(u.run_dir)}">${esc(u.run_dir)}</a>` : ""}${unitStage(u)}</td></tr>`).join("")}</table>`
    : `<p class="muted">Ничего не идёт.</p>`;
  const jobs = s.active_jobs.length ? `<table>${s.active_jobs.map(jobLine).join("")}</table>` : "";
  const p = s.play;
  box.innerHTML = `
    ${s.busy_reason ? `<div class="notice warn">${esc(s.busy_reason)}</div>` : `<div class="notice ok">Свободно: можно писать лист или собирать мир.</div>`}
    <div class="grid">
      <div class="card"><h2>Модель</h2><div class="big">${esc(s.strata.state || "не настроена")}</div>
        <div class="muted">провайдер и модель — в .env (./setup.sh)</div>
        <div class="hint">Включается и выключается сама вместе с листом или сборкой.</div></div>
      <div class="card"><h2>Память</h2><div class="big">${gb(s.mem_available_mb)}</div><div class="muted">свободно из ${gb(s.mem_total_mb)}</div></div>
      <div class="card"><h2>CPU</h2>${s.cpu ? `<div class="row"><div class="big">${s.cpu.util_pct ?? "…"}%</div>
          <span class="pill ${tempCls(s.cpu.temp_c, 80, 90)}">${deg(s.cpu.temp_c)}</span></div>
          <div class="muted">${esc(s.cpu.model)}${s.cpu.cores ? `, ${s.cpu.cores} потоков` : ""}</div>` : `<div class="muted">нет данных</div>`}</div>
      <div class="card"><h2>GPU</h2>${s.gpu ? `<div class="row"><div class="big">${s.gpu.util_pct}%</div>
          <span class="pill ${tempCls(s.gpu.temp_c, 78, 85)}">${deg(s.gpu.temp_c)}</span></div>
          <div class="muted">видеопамять ${gb(s.gpu.used_mb)}${s.gpu.total_mb ? " из " + gb(s.gpu.total_mb) : ""}</div>` : `<div class="muted">нет данных</div>`}</div>
      <div class="card"><h2>Игровой сервер</h2>
        <div class="big">${p.running ? "работает" : p.container ? esc(p.state) : "выключен"}</div>
        ${p.container ? `<div class="muted">мир <b>${esc(p.world_id)}</b>${p.lan_name ? `, в сети «${esc(p.lan_name)}»` : ""}, порт ${p.port}</div>` : `<div class="muted">порт ${p.port}</div>`}
        ${p.run_dir ? `<div><a href="#/world/${encodeURIComponent(p.run_dir)}">карточка мира</a></div>` : ""}
        ${p.container ? `<div class="row" style="margin-top:8px"><button id="who">Кто онлайн?</button><button class="danger" id="pstop">Остановить сервер</button></div><div id="whoout" class="hint">${esc(lastOnline)}</div>` : ""}
      </div>
    </div>
    <div class="card" style="margin-top:14px"><h2>Что идёт на хосте</h2>${units}${jobs ? `<h3>Задания мастерской</h3>${jobs}` : ""}</div>
    <div id="expbox" style="margin-top:14px">${$("#expbox") ? $("#expbox").innerHTML : ""}</div>`;
  const who = $("#who");
  if (who) who.onclick = showOnline;
  const ps = $("#pstop");
  if (ps) ps.onclick = stopPlay;
}
let lastOnline = "";
async function showOnline() {
  const set = (t) => { lastOnline = t; const out = $("#whoout"); if (out) out.textContent = t; };
  set("спрашиваю сервер…");
  try {
    const o = await api("/play/online");
    set((!o.known ? "сервер не ответил" : o.count ? `онлайн ${o.count}: ${o.names.join(", ")}` : "никого нет") + " (" + new Date().toLocaleTimeString("ru-RU") + ")");
  } catch (e) { set(e.message); }
}
async function stopPlay() {
  if (!confirm("Остановить игровой сервер? (сначала проверю, кто онлайн)")) return;
  try {
    const r = await postAsk("/play/stop", {});
    toast(r.message);
    pollStatus();
  } catch (e) { fail(e); }
}

async function pageSheets() {
  const list = await api("/sheets");
  view().innerHTML = `
    <div class="row"><h1>Листы</h1><span class="spacer"></span>
      <a class="btn" href="#/sheet/" id="blank">Написать вручную</a><a class="btn primary" href="#/new">Новый лист моделью</a></div>
    <div class="card"><table>
      <tr><th>Лист</th><th>Мир</th><th>Механики</th><th>Изменён</th><th></th></tr>
      ${list.map((s) => `<tr class="click" data-name="${esc(s.name)}">
        <td class="mono">${esc(s.name)}</td><td>${esc(s.title)} ${s.busy ? `<span class="badge running">пишется</span>` : ""}${s.has_digest ? ` <span class="badge">выжимка книги</span>` : ""}</td>
        <td class="steps-mini">${s.mechanics.map((m) => `<span class="badge">${m}</span>`).join("")}</td>
        <td class="muted">${fmtTime(s.modified)}</td>
        <td><a href="#/build/${encodeURIComponent(s.name)}" onclick="event.stopPropagation()">собрать →</a></td></tr>`).join("") || `<tr><td colspan="5" class="muted">Листов пока нет.</td></tr>`}
    </table></div>`;
  view().querySelectorAll("tr[data-name]").forEach((tr) => (tr.onclick = () => (location.hash = "#/sheet/" + encodeURIComponent(tr.dataset.name))));
}

async function pageSheet(name) {
  const isNew = !name;
  const s = isNew ? { name: "", text: "", problems: [], title: "" } : await api("/sheets/" + encodeURIComponent(name));
  const mech = await api("/mechanics");
  view().innerHTML = `
    <div class="row"><h1>${isNew ? "Новый лист (вручную)" : "Лист " + esc(s.name)}</h1><span class="spacer"></span>
      ${isNew ? "" : `<button class="danger" id="del">Удалить</button><a class="btn" href="#/build/${encodeURIComponent(s.name)}">Собрать мир →</a>`}</div>
    ${s.busy ? `<div class="notice warn">Лист сейчас пишет модель — правка после окончания.</div>` : ""}
    <div id="problems"></div>
    <div class="card">
      ${isNew ? `<label for="nm">Имя файла</label><input type="text" id="nm" placeholder="например: kolobok"><div class="hint">латиница, цифры, - и _</div>` : ""}
      <label for="tx">Текст листа</label>
      <textarea class="editor" id="tx" spellcheck="false">${esc(s.text)}</textarea>
      <div class="row end" style="margin-top:10px"><span class="hint" id="dirty"></span><button class="primary" id="save">${isNew ? "Создать" : "Сохранить"}</button></div>
    </div>
    ${s.digest ? `<div class="card"><details><summary>Выжимка книги (из неё писался лист)</summary><pre class="log" style="background:transparent;color:inherit">${esc(s.digest)}</pre></details></div>` : ""}
    <div class="card"><details><summary>Справка: механики</summary><table>${mech.map((m) => `<tr><td class="mono">${m.id}</td><td>${esc(m.name)}</td><td class="muted">${m.family}</td></tr>`).join("")}</table>
      <p class="hint">Формат — как в образце khavroshechka: поля WORLD, PITCH, SIZE, FINALE, REGION 1, Arrival, шаги «1. … — M#: …», Twist, Side, Payoff.</p></details></div>`;
  showProblems(s.problems);
  const tx = $("#tx");
  let saved = tx.value;
  tx.oninput = () => ($("#dirty").textContent = tx.value !== saved ? "есть несохранённые правки" : "");
  const before = (e) => { if (tx.value !== saved) { e.preventDefault(); e.returnValue = ""; } };
  window.addEventListener("beforeunload", before);
  cleanup = () => window.removeEventListener("beforeunload", before);
  $("#save").onclick = async () => {
    try {
      const r = isNew ? await api("/sheets", { method: "POST", body: { name: $("#nm").value.trim(), text: tx.value } })
        : await api("/sheets/" + encodeURIComponent(s.name), { method: "PUT", body: { text: tx.value } });
      saved = tx.value; $("#dirty").textContent = "";
      showProblems(r.problems);
      toast(r.problems.length ? "Сохранено, но формат с замечаниями" : "Сохранено");
      if (isNew) location.hash = "#/sheet/" + encodeURIComponent(r.name);
    } catch (e) { fail(e); }
  };
  const del = $("#del");
  if (del) del.onclick = async () => {
    if (!confirm(`Удалить лист «${s.name}»? Файл будет удалён (вместе с выжимкой книги, если есть).`)) return;
    try { await api("/sheets/" + encodeURIComponent(s.name), { method: "DELETE" }); saved = tx.value; toast("Удалён"); location.hash = "#/sheets"; } catch (e) { fail(e); }
  };
}
function showProblems(problems) {
  $("#problems").innerHTML = problems && problems.length
    ? `<div class="notice warn">Формат листа: ${problems.map(esc).join("; ")}. Сборка такого листа не запустится.</div>` : "";
}

async function pageNew() {
  const [tales, mech] = await Promise.all([api("/tales"), api("/mechanics")]);
  view().innerHTML = `
    <h1>Новый лист моделью</h1>
    ${lastStatus && lastStatus.busy_reason ? `<div class="notice warn">${esc(lastStatus.busy_reason)}</div>` : ""}
    <div class="card">
      <label>Откуда сюжет</label>
      <div class="tabs">
        <label class="inline"><input type="radio" name="src" value="tale" checked> из сказки</label>
        <label class="inline"><input type="radio" name="src" value="story"> из своего рассказа</label>
        <label class="inline"><input type="radio" name="src" value="book"> из книги (50–100 стр.)</label>
      </div>
      <div id="f-tale">
        <label for="tale">Сказка</label>
        <select id="tale">${tales.map((t) => `<option value="${t.index}">${esc(t.title)} — ${esc(t.gist)}</option>`).join("")}</select>
      </div>
      <div id="f-text" hidden>
        <label for="text">Текст</label>
        <textarea id="text" rows="12" placeholder="Вставьте текст. Первая строка рассказа — название."></textarea>
        <div class="row" style="margin-top:6px"><input type="file" id="file" accept=".txt,text/plain"><span class="hint" id="tlen"></span></div>
        <div id="f-ep" hidden><label for="ep">Эпизод (необязательно)</label><input type="text" id="ep" placeholder="например: глава 3, побег из замка"><div class="hint">Из книги сначала делается выжимка; эпизод — какую часть взять.</div></div>
      </div>
      <label for="nm">Имя листа (файл)</label><input type="text" id="nm" placeholder="например: kolobok"><div class="err" id="e-name"></div>
      <label>Механики основных шагов <span class="muted">(по желанию; не выбрано — модель возьмёт 3–4 и бой)</span></label>
      <div class="mechs">${mech.map((m) => `<label><input type="checkbox" value="${m.id}"> <span class="mono">${m.id}</span> ${esc(m.name)}</label>`).join("")}</div>
      <div class="err" id="e-all"></div>
      <div class="row end" style="margin-top:14px"><span class="hint">Лист пишет модель из .env, обычно несколько минут; книга — дольше.</span><button class="primary" id="go">Написать лист</button></div>
    </div>`;
  const src = () => document.querySelector("input[name=src]:checked").value;
  const tl = () => { const n = $("#text").value.length; $("#tlen").textContent = n ? `${n} символов` + (src() === "story" && n > 8000 ? " (модель прочтёт первые 8000)" : "") : ""; };
  document.querySelectorAll("input[name=src]").forEach((r) => (r.onchange = () => {
    $("#f-tale").hidden = src() !== "tale"; $("#f-text").hidden = src() === "tale"; $("#f-ep").hidden = src() !== "book"; tl();
  }));
  $("#tale").onchange = () => { if (!$("#nm").value) $("#nm").placeholder = "например: " + translit($("#tale").selectedOptions[0].text.split(" — ")[0]); };
  $("#text").oninput = tl;
  $("#file").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    $("#text").value = await f.text(); tl();
    if (!$("#nm").value) $("#nm").value = translit(f.name.replace(/\.txt$/i, "")).slice(0, 40);
  };
  $("#go").onclick = async () => {
    const s = src();
    const body = {
      name: $("#nm").value.trim() || translit(($("#tale").selectedOptions[0] || {}).text?.split(" — ")[0] || ""),
      source: s, mechanics: [...document.querySelectorAll(".mechs input:checked")].map((c) => c.value),
    };
    if (s === "tale") body.tale_index = +$("#tale").value; else body.text = $("#text").value;
    if (s === "book" && $("#ep").value.trim()) body.episode = $("#ep").value.trim();
    $("#e-name").textContent = ""; $("#e-all").textContent = "";
    try {
      const job = await postAsk("/sheets/generate", body);
      toast("Лист пишется");
      location.hash = "#/job/" + job.id;
    } catch (e) {
      const d = (e.body && e.body.details) || {};
      if (d.name) $("#e-name").textContent = d.name;
      $("#e-all").textContent = e.message;
    }
  };
}

const TR = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" };
function translit(s) {
  return [...String(s).toLowerCase()].map((c) => TR[c] ?? c).join("").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

async function pageBuild(sheet) {
  if (!sheet) { location.hash = "#/sheets"; return; }
  const [s, sug] = await Promise.all([api("/sheets/" + encodeURIComponent(sheet)), api("/builds/suggest?sheet=" + encodeURIComponent(sheet))]);
  view().innerHTML = `
    <h1>Сборка мира</h1>
    ${lastStatus && lastStatus.busy_reason ? `<div class="notice warn">${esc(lastStatus.busy_reason)}</div>` : ""}
    ${s.problems.length ? `<div class="notice bad">Лист не в формате: ${s.problems.map(esc).join("; ")}. <a href="#/sheet/${encodeURIComponent(sheet)}">Исправить</a></div>` : ""}
    <div class="card">
      <dl class="kv"><dt>Лист</dt><dd><a href="#/sheet/${encodeURIComponent(sheet)}">${esc(sheet)}</a> — ${esc(s.title)}</dd>
        <dt>Механики</dt><dd>${s.mechanics.join(", ") || "—"}</dd></dl>
      <div class="grid" style="margin-top:8px">
        <div><label for="wid">id мира</label><input type="text" id="wid" value="${esc(sug.world_id)}"><div class="hint">строчная латиница и цифры, 3–16 символов; папка прогона runs/…-world-&lt;id&gt;</div><div class="err" id="e-world_id"></div></div>
        <div><label for="wname">Имя</label><input type="text" id="wname" value="${esc(sug.name)}"><div class="hint">латиницей с заглавной; в сети сервер будет «Имя<b>Test</b>»</div><div class="err" id="e-name"></div></div>
        <div><label for="pfx">Префикс</label><input type="text" id="pfx" value="${esc(sug.prefix)}" maxlength="3"><div class="hint">3 строчные буквы, для команд и тегов мира</div><div class="err" id="e-prefix"></div></div>
      </div>
      <label>Как строить</label>
      <label class="inline"><input type="radio" name="bld" value="single" checked> одиночка — один строитель (быстрее)</label>
      <label class="inline"><input type="radio" name="bld" value="staged"> пошагово — агент на каждую стадию (видно ход по стадиям)</label>
      <label class="inline" style="display:flex;margin-top:8px"><input type="checkbox" id="play"> поставить на игровой сервер после PASS (заменит текущий мир на сервере)</label>
      <div class="err" id="e-all"></div>
      <div class="row end" style="margin-top:14px"><span class="hint">Сборка занимает от получаса до нескольких часов. Закрыть страницу можно — сборка идёт на хосте.</span>
        <button class="primary" id="go" ${s.problems.length ? "disabled" : ""}>Собрать</button></div>
      ${sug.taken_ids.length ? `<p class="hint">Уже были id: ${sug.taken_ids.map(esc).join(", ")}</p>` : ""}
    </div>`;
  const body = () => ({ sheet, world_id: $("#wid").value.trim(), name: $("#wname").value.trim(), prefix: $("#pfx").value.trim(),
    builder: document.querySelector("input[name=bld]:checked").value, play_after: $("#play").checked });
  const showErr = (errs) => ["world_id", "name", "prefix"].forEach((k) => ($("#e-" + k).textContent = errs[k] || ""));
  let t;
  const check = () => { clearTimeout(t); t = setTimeout(async () => { try { showErr((await api("/builds/validate", { method: "POST", body: body() })).errors); } catch (_) { /* */ } }, 300); };
  ["#wid", "#wname", "#pfx"].forEach((s) => ($(s).oninput = check));
  $("#go").onclick = async () => {
    $("#e-all").textContent = "";
    try {
      const job = await postAsk("/builds", body());
      toast("Сборка запущена");
      location.hash = "#/job/" + job.id;
    } catch (e) { showErr((e.body && e.body.details) || {}); $("#e-all").textContent = e.message; }
  };
}

// the experiment queue (./wf queue): every build of its plan, and the experiments waiting after it
const EXP_STATE_RU = { waiting: "ждёт", running: "идёт", done: "готово", "not run": "не запускалась" };
function experimentCard(e) {
  if (!e) return "";
  const bs = e.builds || [];
  // settings every build shares go to the header; the table shows only what differs between the builds
  const kv = (b) => Object.fromEntries((b.settings || "").split(/\s+/).filter(Boolean).map((w) => w.split("=")));
  const all = bs.map(kv), keys = [...new Set(all.flatMap(Object.keys))];
  const differ = keys.filter((k) => new Set(all.map((x) => x[k] ?? "")).size > 1);
  const common = keys.filter((k) => !differ.includes(k)).map((k) => `${k}=${all[0][k] ?? ""}`).join(" ");
  const rows = bs.map((b, i) => `<tr><td>${b.n}</td><td>${esc((b.sheet || "").replace(/\.txt$/, ""))}</td>
    <td class="mono">${esc(differ.map((k) => all[i][k] ?? "").join(" "))}</td>
    <td><span class="badge ${b.state === "done" ? esc(b.verdict) : b.state === "running" ? "running" : ""}">${b.state === "done" ? esc(b.verdict) : EXP_STATE_RU[b.state] || esc(b.state)}</span></td>
    <td>${b.run_dir ? `<a class="mono" href="#/world/${encodeURIComponent(b.run_dir)}">${esc(b.run_dir)}</a>` : ""}</td></tr>`).join("");
  const done = bs.filter((b) => b.state === "done").length;
  const next = (e.next_info && e.next_info.length ? e.next_info : (e.next || []).map((n) => ({ name: n })))
    .map((x) => `<li><b>${esc(x.name)}</b>${x.builds ? ` — ${x.builds} сборок: ${esc((x.sheets || []).join(", "))}` : ""}</li>`).join("");
  return `<div class="card"><h2>Очередь экспериментов</h2>
    ${e.name ? `<h3>${e.running ? "Сейчас" : "Последний"}: эксперимент ${esc(e.name)} — ${bs.length} сборок, готово ${done}</h3>
      <p class="muted">Каждая строка — один мир, в порядке постройки${e.since ? `; начат ${fmtTime(e.since)}` : ""}.${common ? ` Общие настройки: <span class="mono">${esc(common)}</span>` : ""}</p>
      <table><tr><th>№</th><th>Лист</th><th>${esc(differ.join(", ") || "Настройки")}</th><th>Состояние</th><th>Мир</th></tr>${rows}</table>` : ""}
    ${next ? `<h3>Следующие эксперименты</h3><p class="muted">Начнутся по очереди, когда закончатся все сборки текущего.</p><ol>${next}</ol>` : ""}
    <div class="hint">Эксперименты запускаются из терминала (./wf queue); мастерская их показывает, но не останавливает.</div></div>`;
}

async function pageJobs() {
  const [jobs, exp] = await Promise.all([api("/jobs?limit=100"), api("/experiment").catch(() => null)]);
  view().innerHTML = `<h1>Задания</h1>
    <div class="card"><h2>Сейчас на хосте</h2><div id="hostnow"><p class="muted">Загрузка…</p></div></div>
    <div id="expbox">${experimentCard(exp)}</div>
    <div class="card"><h2>Задания мастерской</h2><table><tr><th>Вид</th><th>Что</th><th>Состояние</th><th>Начато</th></tr>
    ${jobs.map(jobLine).join("") || `<tr><td colspan="4" class="muted">Заданий ещё не было.</td></tr>`}</table></div>`;
  if (lastStatus) renderHostNow(lastStatus);
  pollStatus();
}
const ago = (t) => { if (!t) return ""; const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60)); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
// a build's stage and its agent's last action (also for builds started in a terminal or by a queue)
const unitStage = (u) => (u.stage ? `<div><b>${esc(u.stage)}</b>${u.stage_detail ? ` <span class="muted">— ${esc(u.stage_detail)}</span>` : ""}</div>` : "")
  + (u.now ? `<div class="muted mono">${esc(u.now)}</div>` : "");
// all active pibench-* / worldstudio-* units, the studio's and others' (view only: stop is on the job page, own jobs only)
function renderHostNow(s) {
  const box = $("#hostnow");
  if (!box) return;
  if (!s.units.length) { box.innerHTML = `<p class="muted">На хосте ничего не идёт — свободно.</p>`; return; }
  box.innerHTML = `<table><tr><th>Юнит</th><th>Чей</th><th>Что делает</th><th>Идёт</th><th>Прогон</th></tr>
    ${s.units.map((u) => `<tr>
      <td class="mono">${esc(u.name)}</td>
      <td>${u.job_id ? `<a href="#/job/${u.job_id}">мастерская</a>` : "не мастерской"}</td>
      <td>${KIND_RU[u.kind]} <span class="muted mono" title="${esc(u.description)}">${esc(u.what)}</span>${unitStage(u)}</td>
      <td class="muted" title="${u.since ? esc(fmtTime(u.since)) : ""}">${ago(u.since)}</td>
      <td>${u.run_dir ? `<a class="mono" href="#/world/${encodeURIComponent(u.run_dir)}">${esc(u.run_dir)}</a>` : `<span class="muted">—</span>`}</td></tr>`).join("")}
    </table>${s.busy_reason ? `<p class="hint">${esc(s.busy_reason)}</p>` : ""}
    <p class="hint">Только просмотр: чужие юниты мастерская не останавливает.</p>`;
}

async function pageJob(id) {
  let job = await api("/jobs/" + id);
  const title = job.kind === "build" ? `Сборка мира ${esc(job.params.world_id)}` : job.kind === "sheet" ? `Лист ${esc(job.params.name)}` : "Запуск игрового сервера";
  view().innerHTML = `
    <div class="row"><h1>${title}</h1><span class="spacer"></span><span id="state"></span>${job.kind !== "play" ? `<button class="danger" id="stop" hidden>Остановить</button>` : ""}</div>
    <div class="card"><dl class="kv" id="info"></dl><div id="stages"></div><div id="after"></div></div>
    <div class="card"><div class="row"><h2>Журнал</h2><span class="spacer"></span><label class="inline"><input type="checkbox" id="follow" checked> следить</label></div><pre class="log" id="log"></pre></div>`;
  const log = $("#log");
  const append = (text) => {
    if (!text) return;
    log.textContent += text;
    if (log.textContent.length > 400000) log.textContent = log.textContent.slice(-300000);
    if ($("#follow").checked) log.scrollTop = log.scrollHeight;
  };
  const renderJob = (j, p) => {
    job = j;
    $("#state").innerHTML = `<span class="badge ${j.state}">${STATE_RU[j.state]}</span> ${j.result ? `<span class="badge ${esc(j.result)}">${esc(j.result)}</span>` : ""}`;
    const stop = $("#stop");
    if (stop) stop.hidden = !j.active;
    const rows = [["Начато", fmtTime(j.created)]];
    if (j.kind === "build") rows.push(["Лист", `<a href="#/sheet/${encodeURIComponent(j.params.sheet)}">${esc(j.params.sheet)}</a>`], ["Имя / префикс", `${esc(j.params.name)} / ${esc(j.params.prefix)}`], ["Строитель", j.params.builder === "staged" ? "пошагово" : "одиночка"]);
    if (j.kind === "sheet") rows.push(["Источник", SRC_RU[j.params.source] + (j.params.mechanics?.length ? " · механики " + j.params.mechanics.join(", ") : "")]);
    if (p) rows.push(["Стадия", `<b>${esc(p.stage)}</b> ${p.stage_detail ? `<span class="muted">— ${esc(p.stage_detail)}</span>` : ""}`]);
    if (p && p.now) rows.push(["Сейчас", `<span class="mono">${esc(p.now)}</span>${p.now_ago != null ? ` <span class="muted">(${p.now_ago < 1 ? "только что" : Math.round(p.now_ago) + " мин назад"})</span>` : ""}`]);
    if (p) rows.push(["Минут", p.minutes]);
    if (p && p.timeline.length) rows.push(["Ход", p.timeline.map((x, i) => `<div class="${i === p.timeline.length - 1 && j.active ? "" : "muted"}">${esc(x.t)} · ${esc(x.text)}</div>`).join("")]);
    if (j.message) rows.push(["Итог", esc(j.message)]);
    $("#info").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
    if (p && p.stages.length) {
      $("#stages").innerHTML = `<h3>Стадии (пошаговая сборка)</h3><table><tr><th>Стадия</th><th>Попытка</th><th>Событие</th><th class="num">Мин</th></tr>${p.stages.map((s) => `<tr><td>${esc(s.stage)}</td><td>${s.attempt ?? ""}</td><td>${esc(s.event)} ${s.ok === true ? "✓" : s.ok === false ? "✗" : ""} ${esc(s.why || "")}</td><td class="num">${s.min ?? ""}</td></tr>`).join("")}</table>`;
    }
    const after = [];
    const run = (p && p.run_dir) || j.run_dir;
    if (run) after.push(`<a class="btn" href="#/world/${encodeURIComponent(run)}">Карточка мира →</a>`);
    if (j.kind === "sheet" && j.state === "done") after.push(`<a class="btn" href="#/sheet/${encodeURIComponent(j.params.name)}">Открыть лист</a><a class="btn primary" href="#/build/${encodeURIComponent(j.params.name)}">Собрать мир →</a>`);
    $("#after").innerHTML = after.length ? `<div class="row" style="margin-top:12px">${after.join("")}</div>` : "";
  };
  renderJob(job, job.kind === "build" ? await api(`/builds/${id}/progress`) : null);
  const stop = $("#stop");
  if (stop) stop.onclick = async () => {
    if (!confirm("Остановить? Работа модели до этого места пропадёт.")) return;
    try { await api(`/jobs/${id}/stop`, { method: "POST" }); toast("Остановлено"); } catch (e) { fail(e); }
  };
  const es = new EventSource(`/api/jobs/${id}/events`);
  let progress = null;
  es.addEventListener("log", (e) => append(JSON.parse(e.data).text));
  es.addEventListener("progress", (e) => { progress = JSON.parse(e.data); });
  es.addEventListener("job", (e) => renderJob(JSON.parse(e.data), progress));
  es.addEventListener("end", () => { es.close(); pollStatus(); });
  es.onerror = () => { /* the browser reconnects by itself */ };
  cleanup = () => es.close();
}

let worldsStudioOnly = false;
const busyRuns = () => new Set(((lastStatus && lastStatus.units) || []).map((u) => u.run_dir).filter(Boolean));
async function pageWorlds() {
  const list = await api("/worlds" + (worldsStudioOnly ? "?studio=1" : ""));
  view().innerHTML = `
    <div class="row"><h1>Миры</h1><span class="spacer"></span><label class="inline"><input type="checkbox" id="only" ${worldsStudioOnly ? "checked" : ""}> только собранные мастерской</label></div>
    <div class="card"><table><tr><th>Дата</th><th>Мир</th><th>Прогон</th><th>Вердикт</th><th class="num">Минут</th><th class="num">Рецензия</th></tr>
    ${list.map((r) => `<tr class="click" data-run="${esc(r.dir)}"><td class="muted">${esc(r.date)}</td><td>${esc(r.title)} ${r.playable ? "" : `<span class="muted">(нет мира)</span>`}${busyRuns().has(r.dir) ? ` <span class="badge running" title="С этим прогоном сейчас работает юнит на хосте (см. Задания)">в работе</span>` : ""}</td>
      <td class="mono muted">${esc(r.dir.slice(10))}</td><td><span class="badge ${esc(r.verdict)}">${esc(r.verdict)}</span></td>
      <td class="num">${r.minutes ?? ""}</td><td class="num">${r.review_score ?? ""}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">Прогонов нет.</td></tr>`}
    </table></div>`;
  $("#only").onchange = (e) => { worldsStudioOnly = e.target.checked; pageWorlds(); };
  view().querySelectorAll("tr[data-run]").forEach((tr) => (tr.onclick = () => (location.hash = "#/world/" + encodeURIComponent(tr.dataset.run))));
}

async function pageWorld(run) {
  const d = await api("/worlds/" + encodeURIComponent(run));
  const p = lastStatus ? lastStatus.play : null;
  const onServer = p && p.running && p.run_dir === run;
  const checks = Object.entries(d.checks || {}).filter(([, v]) => typeof v !== "object");
  const verdictNote = d.verdict === "PASS" ? "" : `<div class="notice warn">Вердикт ${esc(d.verdict)}: мир может быть не проходим до конца.</div>`;
  view().innerHTML = `
    <div class="row"><h1>${esc(d.title)}</h1><span class="badge ${esc(d.verdict)}">${esc(d.verdict)}</span><span class="spacer"></span>
      ${d.playable ? `<button class="primary" id="play">${onServer ? "Перезапустить на сервере" : "Играть"}</button>` : ""}
      ${p && p.container ? `<button class="danger" id="pstop">Остановить сервер</button>` : ""}</div>
    ${onServer ? `<div class="notice ok">Этот мир сейчас на игровом сервере${p.lan_name ? `: в сети ищите «${esc(p.lan_name)}»` : ""} (порт ${p.port}).</div>` : ""}
    ${d.playable ? verdictNote : `<div class="notice info">В этом прогоне нет собранного мира (world.tar.gz).</div>`}
    <div class="card"><dl class="kv"><dt>Прогон</dt><dd class="mono">${esc(d.dir)}</dd><dt>Дата</dt><dd>${esc(d.date)}</dd>
      ${d.minutes ? `<dt>Время</dt><dd>${d.minutes} мин</dd>` : ""}${d.world_id ? `<dt>id</dt><dd>${esc(d.world_id)}</dd>` : ""}
      ${checks.length ? `<dt>Проверки</dt><dd>${checks.map(([k, v]) => `${esc(k)}: <b>${esc(v)}</b>`).join(" · ")}</dd>` : ""}</dl>
      ${d.pitch ? `<p>${esc(d.pitch)}</p>` : ""}</div>
    ${d.steps.length ? `<div class="card"><h2>Шаги плана</h2><table><tr><th>#</th><th>Шаг</th><th>Механика</th><th>Награда</th></tr>
      ${d.steps.map((s) => `<tr><td>${esc(s.sheet)}</td><td><b>${esc(s.short)}</b>${s.needs_two ? ` <span class="badge">вдвоём</span>` : ""}<div class="hint">${esc(s.story)}</div></td>
        <td><span class="mono">${esc(s.mechanic)}</span> ${esc(s.mechanic_name)}</td><td>${esc(stripMc(s.reward))}</td></tr>`).join("")}</table></div>` : ""}
    <div class="grid">
      ${d.riddles.length ? `<div class="card"><h2>Загадка</h2>${d.riddles.map((r) => `<p>${esc(r.question)}</p><p>Ответ: <b>${esc(r.answer)}</b>${r.wrong ? ` <span class="muted">(неверные: ${esc(r.wrong.join(", "))})</span>` : ""}</p>`).join("")}</div>` : ""}
      ${d.twist ? `<div class="card"><h2>Поворот</h2><p>${esc(d.twist.what)}</p>${d.twist.change ? `<p class="muted">${esc(d.twist.change)}</p>` : ""}</div>` : ""}
      ${d.finale ? `<div class="card"><h2>Финал и награда</h2><p>${esc(d.finale.what || "")}</p>${d.finale.victory ? `<p><b>${esc(stripMc(d.finale.victory))}</b></p>` : ""}</div>` : ""}
      ${d.side.length ? `<div class="card"><h2>Побочные задания</h2>${d.side.map((s) => `<p><b>${esc(s.id || "")}</b> ${esc(s.type || "")} ${s.reward ? "— " + esc(stripMc(s.reward)) : ""}</p>`).join("")}</div>` : ""}
    </div>
    ${d.reviews.map((r) => `<div class="card"><h2>Рецензия (${esc(r.file)})</h2>
      <dl class="kv"><dt>Творчество</dt><dd><b>${r.creativity ?? "—"}</b>/10 ${esc(r.creativity_why)}</dd><dt>Средний шаг</dt><dd>${r.mean_step ?? "—"}/20</dd>${r.verdict ? `<dt>Итог</dt><dd>${esc(r.verdict)}</dd>` : ""}</dl>
      ${r.steps.length ? `<h3>Шаги</h3><table>${r.steps.map((s) => `<tr><td class="mono">${esc(s.id)}</td><td class="num">${s.total ?? ""}</td><td>${esc(s.why)}</td></tr>`).join("")}</table>` : ""}
      ${r.issues.length ? `<h3>Замечания</h3><table>${r.issues.map((i) => `<tr><td><span class="badge ${i.severity === "high" ? "FAIL" : ""}">${esc(i.severity)}</span></td><td>${esc(i.what)}<div class="hint">${esc(i.fix)}</div></td></tr>`).join("")}</table>` : ""}
    </div>`).join("")}
    ${d.sheet_text ? `<div class="card"><details><summary>Сценарный лист этого прогона</summary><pre class="log" style="background:transparent;color:inherit">${esc(d.sheet_text)}</pre></details></div>` : ""}`;
  const play = $("#play");
  if (play) play.onclick = async () => {
    if (!confirm("Поставить этот мир на игровой сервер? Текущий мир на сервере будет заменён (сначала проверю, кто онлайн). Запуск занимает несколько минут.")) return;
    try { const job = await postAsk("/play", { run }); toast("Сервер запускается"); location.hash = "#/job/" + job.id; } catch (e) { fail(e); }
  };
  const ps = $("#pstop");
  if (ps) ps.onclick = async () => { await stopPlay(); pageWorld(run); };
}
const stripMc = (s) => String(s ?? "").replace(/§./g, "");

// ── start ──
pollStatus();
setInterval(() => { if (!document.hidden) pollStatus(); }, 3000);
navigate();
