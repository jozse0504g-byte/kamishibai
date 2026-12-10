/* Kamishibai — prototipo front-end.
   Los datos viven en localStorage (solo este navegador). Para que todos los
   dispositivos compartan datos y la privacidad sea real, hay que mover
   `load()`/`save()` y el login a un backend (ver README/notas). */
const KEY = "kamishibai_v1";
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie"];
const MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

/* ---------- fechas ---------- */
const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const weekKey = d => key(mondayOf(d));
const todayKey = key(new Date());

/* ---------- datos (se sincronizan con Netlify Blobs vía /api) ---------- */
const DEFAULT_CHECKLIST = [
  { t: "Termo limpio" },
  { t: "Área libre de residuos" },
  { t: "Bolsas dobladas y/o desechadas" },
  { t: "Orden de documentos y objetos" },
  { t: "Superficie libre de alimentos" },
  { t: "Cumplimiento del horario de corte" },
  { t: "Silla en su lugar (opcional)" },
];
const cloneCk = () => DEFAULT_CHECKLIST.map(x => ({ ...x }));
function normCk(a) {
  if (!Array.isArray(a)) return cloneCk();
  if (a.length && a.every(x => typeof x === "string") && a[0] === "Escritorio limpio y ordenado") return cloneCk(); // lista de ejemplo anterior
  return a.map(x => typeof x === "string" ? { t: x } : { t: String(x.t || ""), d: String(x.d || "") });
}
function seed() {
  const names = ["Valeria Ortiz", "Mateo Salas", "Camila Reyes", "Diego Navarro", "Sofía Luna", "Andrés Paredes", "Lucía Vega", "Bruno Herrera"];
  const people = names.map((name, i) => ({ id: "p" + (i + 1), name, photo: "" }));
  const marks = {};
  const mon = mondayOf(new Date());
  let s = 7;
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  for (let w = -6; w <= 0; w++) for (let d = 0; d < 5; d++) {
    const day = addDays(mon, w * 7 + d);
    if (key(day) > todayKey) continue;
    people.forEach(p => { const r = rnd(); if (r < .5) marks[p.id + "|" + key(day)] = { type: "check", note: "" }; else if (r < .6) marks[p.id + "|" + key(day)] = { type: "cross", note: "" }; });
  }
  return { people, marks, checklist: cloneCk(), vig: { [weekKey(new Date())]: "p3" }, texts: {}, codes: { admin: "potato", inspector: "pato" } };
}
let db = { people: [], marks: {}, vig: {}, texts: {}, codes: {} };
let version = 0, chain = Promise.resolve();
let token = null; // la sesión no se conserva: al recargar vuelve la portada

async function api(method, path, body) {
  return fetch(path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
}
let LOCAL = false; // true cuando no hay servidor (abrir index.html directo): datos en localStorage, admin sin clave
const loadLocal = () => { let d; try { d = JSON.parse(localStorage.getItem(KEY)); } catch {} d = d || seed(); d.checklist = normCk(d.checklist); if (!d.codes || d.codes.inspector === undefined) d.codes = { admin: "potato", inspector: "pato" }; return d; };
function live() {} // indicador de conexiu00f3n eliminado
const busy = () => document.querySelector("dialog[open]") || (document.activeElement && document.activeElement.closest && (document.activeElement.closest("#ckPop") || (document.activeElement.closest("[data-edit]") && isAdmin())));
// Evita el parpadeo de los textos/colores por defecto: la portada se muestra al llegar los datos del admin
function ready() { document.body.classList.remove("loading"); }
setTimeout(ready, 4000); // por si el servidor tarda: nunca dejar la página oculta
async function pull(force) {
  if (LOCAL) { live(); return; }
  if (!token && false) return;
  if (!force && busy()) return;
  try {
    const r = await api("GET", "/api/state?v=" + (force ? 0 : version) + "&r=" + role);
    if (r.status === 401) { doLogout(); return; }
    const j = await r.json(); live(true);
    if (j.unchanged) { ready(); return; }
    db = { people: [], marks: {}, vig: {}, texts: {}, codes: {}, checklist: [], ...j.db }; version = j.version; role = j.role; db.checklist = normCk(db.checklist); render(); ready();
  } catch { live(false); ready(); }
}
function save() {
  if (!canMark()) return;
  if (LOCAL) { localStorage.setItem(KEY, JSON.stringify(db)); toast("Guardado solo en este navegador (modo local)", "warn"); return; }
  chain = chain.then(async () => {
    const r = await api("PUT", "/api/state", { baseVersion: version, db });
    if (r.status === 409) { await pull(true); toast("Otro administrador hizo cambios; se recargaron los datos", "bad"); return; }
    if (!r.ok) { const j = await r.json().catch(() => ({})); toast(j.error || "No se pudo guardar", "bad"); await pull(true); return; }
    version = (await r.json()).version; toast("Guardado");
  }).catch(() => toast("No se pudo guardar. Revisa tu conexión", "bad"));
}
// Aviso flotante tipo Apple
let toastTimer = null;
function toast(msg, kind) {
  let t = document.getElementById("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = msg; t.className = "show " + (kind || "");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), kind === "bad" ? 5000 : 1800);
}
let timer = null;
function startPolling() { clearInterval(timer); } // sin actualizaciu00f3n automu00e1tica: los datos se cargan al abrir o recargar la pu00e1gina

/* ---------- estado ---------- */
let role = "guest";
let entered = false;
let period = "week", cursor = new Date();

const isAdmin = () => role === "admin";
const canMark = () => role === "admin" || role === "inspector"; // ve nombres y marca ✓/✕
const ROLE_NAME = { guest: "Espectador", inspector: "Inspector", admin: "Administrador" };
// conteo total de ✓/✕ en un rango (los espectadores reciben solo conteos del servidor)
function totals(s, e) {
  let ok = 0, bad = 0;
  if (db.counts) { for (const d in db.counts) if (d >= s && d <= e) { ok += db.counts[d].ok; bad += db.counts[d].bad; } }
  else for (const k in db.marks) { const d = k.split("|")[1]; if (d >= s && d <= e) db.marks[k].type === "check" ? ok++ : bad++; }
  return { ok, bad };
}

/* ---------- avatares ---------- */
const hue = id => [...id].reduce((a, c) => a + c.charCodeAt(0) * 37, 0) % 360;
const svg = x => "data:image/svg+xml;utf8," + encodeURIComponent(x);
function avatar(p, anon) {
  if (anon) return svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#e5e5ea"/><circle cx="50" cy="38" r="17" fill="#c7c7cc"/><path d="M16 100c4-26 20-36 34-36s30 10 34 36z" fill="#c7c7cc"/></svg>`);
  if (p.photo) return p.photo;
  const h = hue(p.id), ini = p.name.split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
  return svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},70%,72%)"/><stop offset="1" stop-color="hsl(${(h + 50) % 360},70%,55%)"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/><text x="50" y="62" font-family="Inter,Arial" font-size="38" font-weight="600" fill="#fff" text-anchor="middle">${esc(ini)}</text></svg>`);
}
const dots = () => `<span class="dots" aria-label="Nombre oculto"><i></i><i></i><i></i><i></i><i></i></span>`;
const whoHTML = (p, extra = "") => canMark()
  ? `<div class="who"><img class="av" src="${esc(avatar(p))}" alt=""><span class="wn">${esc(p.name)}</span>${extra}</div>`
  : `<div class="who"><img class="av ghost" src="${esc(avatar(p, true))}" alt="">${dots()}</div>`;

/* ---------- periodos ---------- */
function buckets() {
  if (period === "day") return [{ label: DAYS[(cursor.getDay() + 6) % 7] || "", s: key(cursor), e: key(cursor), day: true }];
  if (period === "week") { const m = mondayOf(cursor); return DAYS.map((l, i) => { const k = key(addDays(m, i)); return { label: l + " " + addDays(m, i).getDate(), s: k, e: k, day: true }; }); }
  if (period === "month") {
    const y = cursor.getFullYear(), mo = cursor.getMonth(), out = []; let w = 1;
    let m = mondayOf(new Date(y, mo, 1));
    while (m.getMonth() <= mo && m.getFullYear() === y || m < new Date(y, mo + 1, 1)) {
      const a = addDays(m, 0) < new Date(y, mo, 1) ? new Date(y, mo, 1) : m;
      let b = addDays(m, 6); if (b.getMonth() !== mo) b = new Date(y, mo + 1, 0);
      out.push({ label: "Sem " + w++, s: key(a), e: key(b) });
      m = addDays(m, 7); if (m > new Date(y, mo + 1, 0)) break;
    }
    return out;
  }
  const y = cursor.getFullYear();
  return MONTHS.map((l, i) => ({ label: l, s: key(new Date(y, i, 1)), e: key(new Date(y, i + 1, 0)) }));
}
function periodLabel() {
  const o = { day: () => cursor.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" }), week: () => { const m = mondayOf(cursor), f = addDays(m, 4); return `${m.getDate()} ${MONTHS[m.getMonth()]} – ${f.getDate()} ${MONTHS[f.getMonth()]} ${f.getFullYear()}`; }, month: () => cursor.toLocaleDateString("es", { month: "long", year: "numeric" }), year: () => String(cursor.getFullYear()) };
  return o[period]();
}
function marksIn(pid, s, e) {
  let ok = 0, bad = 0;
  for (const k in db.marks) { const [id, d] = k.split("|"); if (id === pid && d >= s && d <= e) db.marks[k].type === "check" ? ok++ : bad++; }
  return { ok, bad };
}
function shuffleSeed(arr, seedStr) {
  const h = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return [...arr].sort((a, b) => h(a.id + seedStr) - h(b.id + seedStr));
}

/* ---------- render ---------- */
function render() {
  document.body.classList.toggle("is-admin", isAdmin());
  document.body.dataset.role = role;
  if (role === "inspector") { period = "week"; cursor = new Date(); } // el inspector solo trabaja la semana actual
  ["#periodSeg", "#prev", "#next", "#today"].forEach(s => $(s).hidden = role === "inspector");
  $("#rolePill").textContent = ROLE_NAME[role];
  $("#adminPanel").hidden = !isAdmin();
  $("#periodLabel").textContent = periodLabel();
  document.querySelectorAll("#periodSeg button").forEach(b => b.classList.toggle("on", b.dataset.p === period));
  renderBento(); renderTotals(); renderTable(); if (isAdmin()) renderAdmin(); applyTexts(); renderPalette();
  if (ckOpen) { ckAnchor = document.querySelector(".ck-btn"); if (ckAnchor) placeChecklist(); if (!document.activeElement.closest("#ckPop")) renderChecklist(); }
}

// Totales por mes (solo conteos, sin nombres). El inspector no lo ve.
function renderTotals() {
  const box = $("#totals");
  box.hidden = role === "inspector";
  if (role === "inspector") { box.innerHTML = ""; return; }
  const sp = period; period = "month"; const mb = buckets(); period = sp;
  const mt = totals(mb[0].s, mb[mb.length - 1].e);
  const nums = t => `<div class="tot-row"><div class="tn ok"><b>${t.ok}</b><span>✓ Todo bien</span></div><div class="tn bad"><b>${t.bad}</b><span>✕ ${t.bad === 1 ? "Strike" : "Strikes"}</span></div></div>`;
  const list = mb.map(b => { const t = totals(b.s, b.e); return `<li><span>${esc(b.label)}</span><span class="counts"><span class="${t.ok ? "ok" : "z"}">✓${t.ok}</span><span class="${t.bad ? "bad" : "z"}">✕${t.bad}</span></span></li>`; }).join("");
  const monthName = cursor.toLocaleDateString("es", { month: "long", year: "numeric" });
  box.className = "totals one";
  box.innerHTML = `<div class="card tot"><span class="chip" data-edit="chipMonth">Mes</span><h2 data-edit="totMonthTitle">Totales por mes</h2><p class="muted small" style="text-transform:capitalize">${monthName}</p>${nums(mt)}<ul class="wk">${list}</ul></div>`;
}

function range() { const b = buckets(); return [b[0].s, b[b.length - 1].e]; }

function renderBento() {
  const [s, e] = range();
  $("#bento").hidden = role === "guest";
  if (role === "guest") { $("#bento").innerHTML = ""; return; }
  $("#bento").className = "bento";
  let ok = 0, bad = 0; db.people.forEach(p => { const m = marksIn(p.id, s, e); ok += m.ok; bad += m.bad; });
  const v = db.people.find(p => p.id === db.vig[weekKey(cursor)]);
  const vigHTML = v
    ? (canMark() ? `<div class="vig"><img class="av" src="${esc(avatar(v))}" alt=""><strong>${esc(v.name)}</strong></div>` : `<div class="vig"><img class="av ghost" src="${esc(avatar(v, true))}" alt="">${dots()}</div>`)
    : `<span class="lbl">Sin asignar</span>`;
  $("#bento").innerHTML = `
    <div class="tile dark"><span class="lbl" data-edit="tileVig">Inspector de la semana</span>${vigHTML}<span class="lbl">${canMark() ? "Solo tú lo ves" : "Alguien está observando."}</span></div>
    <div class="tile okt"><span class="lbl" data-edit="tileOk">Todo bien</span><span class="big">${ok}</span><span class="lbl" data-edit="tileOkSub">✓ en el periodo</span></div>
    <div class="tile badt"><span class="lbl" data-edit="tileBad">Reglas no cumplidas</span><span class="big">${bad}</span><span class="lbl" data-edit="tileBadSub">✕ en el periodo</span></div>
    <div class="tile"><span class="lbl" data-edit="tileTeam">Equipo</span><span class="big">${db.people.length}</span><span class="lbl" data-edit="tileTeamSub">colaboradores</span></div>`;
}

// Botón “todo bien” por día (inspector y admin): marca ✓ a todos los que aún no tienen marca. Si ya están todos en ✓, los quita.
function allOkBtn(b) {
  if (!canMark() || !db.people.length) return "";
  const all = db.people.every(p => db.marks[p.id + "|" + b.s]?.type === "check"), fut = b.s > todayKey;
  return `<button class="allok ${all ? "on" : ""}" data-allok="${b.s}" ${fut ? "disabled" : ""} title="${all ? "Quitar todos los ✓ de este día" : "Marcar todos ✓ (todo bien)"}" aria-label="${all ? "Quitar todos los palomitas" : "Marcar todos con palomita"}">✓<span class="t"> Todos</span></button>`;
}

function renderTable() {
  const bs = buckets(), single = bs.every(b => b.s === b.e);
  if (role === "guest") {
    const row = (label, cls, sym, f) => `<tr><td><div class="who"><span class="cell ${cls}">${sym}</span>${label}</div></td>${bs.map(b => { const n = totals(b.s, b.e)[f]; return `<td><span class="bignum ${n ? cls : "z"}">${n}</span></td>`; }).join("")}</tr>`;
    const head = `<tr><th>Conteo del equipo</th>${bs.map(b => `<th class="${b.s === todayKey && single ? "today-col" : ""}">${esc(b.label)}${single ? allOkBtn(b) : ""}</th>`).join("")}</tr>`;
    $("#tbl").innerHTML = `<thead>${head}</thead><tbody>${row("Todo bien", "ok", "✓", "ok")}${row("Strikes", "bad", "✕", "bad")}</tbody>`;
    $("#tblNote").textContent = "Solo se muestra el conteo total. Nadie ve nombres.";
    return;
  }
  const people = db.people; // el orden lo define el admin
  const head = `<tr><th>Colaborador</th>${bs.map(b => `<th class="${b.s === todayKey && single ? "today-col" : ""}">${esc(b.label)}${single ? allOkBtn(b) : ""}</th>`).join("")}</tr>`;
  const vigId = db.vig[weekKey(cursor)];
  const rows = people.map(p => `<tr class="${p.id === vigId ? "is-vig" : ""}"><td>${whoHTML(p, p.id === vigId ? '<span class="vig-badge">👁 Inspector</span>' : "")}</td>${bs.map(b => {
    if (single) {
      const m = db.marks[p.id + "|" + b.s], fut = b.s > todayKey;
      const cls = m ? (m.type === "check" ? "ok" : "bad") : "", sym = m ? (m.type === "check" ? "✓" : "✕") : (canMark() ? "+" : "·");
      if (canMark()) return `<td><button class="cell edit ${cls}" data-p="${p.id}" data-d="${b.s}" title="${m && m.note ? esc(m.note) : ""}">${sym}</button></td>`;
      return `<td><span class="cell ${cls || "idle"}" ${fut ? 'style="opacity:.4"' : ""}>${sym}</span></td>`;
    }
    const c = marksIn(p.id, b.s, b.e);
    return `<td><span class="counts"><span class="${c.ok ? "ok" : "z"}">✓${c.ok}</span><span class="${c.bad ? "bad" : "z"}">✕${c.bad}</span></span></td>`;
  }).join("")}</tr>`).join("");
  $("#tbl").innerHTML = `<thead>${head}</thead><tbody>${rows || `<tr><td class="empty">Aún no hay colaboradores.</td></tr>`}</tbody>`;
  $("#tblNote").textContent = canMark()
    ? (single ? "Toca un círculo para marcar ✓ o ✕." : "Cambia a Día o Semana para editar marcas.")
    : "Los nombres son confidenciales. Solo se muestra cómo avanza el equipo.";
}

function renderRanks() {
  const [s, e] = range();
  const stats = db.people.map(p => ({ p, ...marksIn(p.id, s, e) }));
  const fill = (el, field) => {
    const top = stats.filter(x => x[field] > 0).sort((a, b) => b[field] - a[field]).slice(0, 5);
    $(el).innerHTML = top.length ? top.map((x, i) => `<li><span class="pos">${i + 1}</span>${whoHTML(x.p)}<span class="n">${field === "ok" ? "✓" : "✕"} ${x[field]}</span></li>`).join("") : `<li class="empty">Sin datos todavía.</li>`;
  };
  fill("#rankOk", "ok"); fill("#rankBad", "bad");
}

function renderAdmin() {
  const vw = db.vig[weekKey(cursor)];
  $("#peopleList").innerHTML = db.people.map(p => `<li class="${p.id === vw ? "is-vig" : ""}"><img class="av" src="${esc(avatar(p))}" alt=""><span class="nm">${esc(p.name)}</span>${p.id === vw ? '<span class="vig-badge">👁 Inspector de la semana</span>' : ""}<button data-up-p="${p.id}" title="Subir">↑</button><button data-dn-p="${p.id}" title="Bajar">↓</button><button data-edit-p="${p.id}">Editar</button><button class="del" data-del-p="${p.id}">Quitar</button></li>`).join("");
  const wk = weekKey(cursor);
  $("#vigSel").innerHTML = `<option value="">— Sin asignar —</option>` + db.people.map(p => `<option value="${p.id}" ${db.vig[wk] === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  $("#codeAdmin").value = (db.codes && db.codes.admin) || "";
  $("#codeInspector").value = (db.codes && db.codes.inspector) || "";
}

/* ---------- textos editables ---------- */
function applyTexts() {
  document.querySelectorAll("[data-edit]").forEach(el => {
    const k = el.dataset.edit;
    if (el.dataset.def === undefined) el.dataset.def = el.innerHTML;
    el.innerHTML = db.texts[k] ?? el.dataset.def;
    el.contentEditable = isAdmin();
    el.spellcheck = false;
  });
}
document.addEventListener("focusout", e => {
  const el = e.target.closest && e.target.closest("[data-edit]");
  if (el && isAdmin()) { db.texts[el.dataset.edit] = el.innerHTML; save(); }
});

/* ---------- acceso: invitados sin clave, admin con clave ---------- */
function showApp() {
  $("#login").hidden = !loginOpen;
  $("#app").hidden = !entered;
  $("#cover").classList.toggle("gone", entered);
  $("#logout").hidden = false;
  $("#coverBtn").hidden = !canMark();
  render(); pull(true); startPolling();
}
function enter(r) {
  role = r;
  entered = true; loginOpen = false; showApp(); window.scrollTo(0, 0);
}
const coverEditing = () => $("#cover").classList.contains("editing");
let loginRole = "admin";
// Entrar con un perfil. Si el perfil tiene contraseña configurada, la pide; si no, entra directo.
async function tryEnter(r) {
  if (coverEditing()) return;
  if (r === "guest") { enter("guest"); return; }
  if (LOCAL) { db = loadLocal(); loginRole = r; if (db.codes[r]) openLogin(true); else enter(r); return; }
  loginRole = r;
  try {
    const res = await api("POST", "/api/login", { role: r, code: "" });
    if (res.ok) { token = (await res.json()).token; version = 0; enter(r); }
    else openLogin(true);
  } catch { openLogin(true); }
}
$("#enterGuest").onclick = () => tryEnter("guest");
$("#enterInspector").onclick = () => tryEnter("inspector");
$("#enterAdmin").onclick = () => tryEnter("admin");
$("#coverBtn").onclick = $("#editCover").onclick = () => { $("#cover").classList.add("editing"); $("#cover").classList.remove("gone"); };
$("#coverDone").onclick = () => { $("#cover").classList.remove("editing"); $("#cover").classList.add("gone"); if (document.activeElement) document.activeElement.blur(); };

/* paletas del degradado de la portada */
const PALETTES = {
  naranja: ["Naranja", "#ff9500", "#ff3b30", "#ffcc00", "#ff6a00"],
  rojo: ["Rojo", "#ff3b30", "#ff2d55", "#ff9500", "#d70015"],
  rosa: ["Rosa", "#ff2d92", "#ff6bb5", "#ffb3d9", "#d6246e"],
  violeta: ["Violeta", "#bf5af2", "#5e5ce6", "#ff6bb5", "#8944ab"],
  azul: ["Azul", "#0a84ff", "#5e5ce6", "#64d2ff", "#0040dd"],
  turquesa: ["Turquesa", "#40e0d0", "#0a84ff", "#64d2ff", "#00a896"],
  verde: ["Verde", "#30d158", "#00c7be", "#a3e635", "#248a3d"],
  amarillo: ["Amarillo", "#ffd60a", "#ff9f0a", "#fff176", "#ffb800"],
  grafito: ["Grafito", "#8e8e93", "#48484a", "#d1d1d6", "#636366"],
};
function renderPalette() {
  const k = PALETTES[db.texts.coverPalette] ? db.texts.coverPalette : "naranja", p = PALETTES[k], c = $("#cover");
  [1, 2, 3, 4].forEach(i => c.style.setProperty("--c" + i, p[i]));
  $("#palette").innerHTML = Object.entries(PALETTES).map(([id, v]) =>
    `<button class="sw ${id === k ? "on" : ""}" data-pal="${id}" title="${v[0]}" aria-label="${v[0]}" style="background:linear-gradient(135deg,${v[1]},${v[2]},${v[3]})"></button>`).join("");
}
$("#palette").onclick = e => { const b = e.target.closest("[data-pal]"); if (!b || !canMark()) return; db.texts.coverPalette = b.dataset.pal; save(); renderPalette(); };
let loginOpen = false;
function openLogin(v) { loginOpen = v; $("#login").hidden = !v; if (v) { $("#loginTitle").textContent = ROLE_NAME[loginRole]; setTimeout(() => $("#code").focus(), 50); } }
function doLogout() { location.reload(); } // volver a la portada = recargar
$("#loginClose").onclick = () => openLogin(false);
$("#loginForm").onsubmit = async e => {
  e.preventDefault();
  if (LOCAL) {
    if ($("#code").value === (db.codes[loginRole] || "")) { $("#code").value = ""; $("#loginErr").hidden = true; enter(loginRole); } else $("#loginErr").hidden = false;
    return;
  }
  try {
    const r = await api("POST", "/api/login", { role: loginRole, code: $("#code").value });
    if (!r.ok) throw 0;
    const j = await r.json();
    token = j.token; $("#code").value = ""; $("#loginErr").hidden = true; version = 0; enter(loginRole);
  } catch { $("#loginErr").hidden = false; }
};
$("#logout").onclick = doLogout;
// El logo / nombre regresa al inicio (portada). Para el admin, el texto del nombre sigue siendo editable.
$("#home").addEventListener("click", e => { if (isAdmin() && e.target.closest("[data-edit]")) return; doLogout(); });
$("#home").addEventListener("keydown", e => { if (e.key === "Enter" && !(isAdmin() && e.target.closest("[data-edit]"))) doLogout(); });

/* ---------- navegación ---------- */
$("#periodSeg").onclick = e => { const b = e.target.closest("button"); if (b) { period = b.dataset.p; render(); } };
function step(n) {
  if (role === "inspector") return;
  if (period === "day") cursor = addDays(cursor, n);
  else if (period === "week") cursor = addDays(cursor, 7 * n);
  else if (period === "month") cursor = new Date(cursor.getFullYear(), cursor.getMonth() + n, 1);
  else cursor = new Date(cursor.getFullYear() + n, 0, 1);
  render();
}
$("#prev").onclick = () => step(-1); $("#next").onclick = () => step(1);
$("#today").onclick = () => { cursor = new Date(); render(); };

/* ---------- marcar ---------- */
let target = null;
$("#tbl").onclick = e => {
  const b = e.target.closest(".cell.edit"); if (!b || !canMark()) return;
  const p = db.people.find(x => x.id === b.dataset.p); target = { pid: p.id, d: b.dataset.d };
  const m = db.marks[p.id + "|" + b.dataset.d];
  $("#markWho").textContent = p.name;
  $("#markWhen").textContent = parse(b.dataset.d).toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" });
  $("#markNote").value = m ? m.note : "";
  $("#markDlg").showModal();
};
function setMark(type) {
  const k = target.pid + "|" + target.d;
  if (type) db.marks[k] = { type, note: $("#markNote").value.trim() }; else delete db.marks[k];
  save(); $("#markDlg").close(); render();
}
document.querySelectorAll(".mk").forEach(b => b.onclick = () => setMark(b.dataset.t));
$("#markClear").onclick = () => setMark(null);
$("#markClose").onclick = () => $("#markDlg").close();

/* ---------- personas ---------- */
let editing = null, photoData = "";
function openPerson(id) {
  editing = id; const p = db.people.find(x => x.id === id) || { name: "", photo: "", id: "new" };
  photoData = p.photo || "";
  $("#personTitle").textContent = id ? "Editar colaborador" : "Nuevo colaborador";
  $("#personName").value = p.name; $("#personUrl").value = /^https?:/.test(p.photo) ? p.photo : "";
  $("#personImg").src = avatar({ ...p, photo: photoData, name: p.name || "?" });
  $("#personDlg").showModal();
}
$("#addPerson").onclick = () => openPerson(null);
$("#personCancel").onclick = () => $("#personDlg").close();
$("#personUrl").oninput = e => { photoData = e.target.value.trim(); $("#personImg").src = photoData || avatar({ id: "new", name: $("#personName").value || "?", photo: "" }); };
$("#personFile").onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  const img = new Image(), url = URL.createObjectURL(f);
  img.onload = () => { const c = document.createElement("canvas"), n = 240, r = Math.min(img.width, img.height); c.width = c.height = n; c.getContext("2d").drawImage(img, (img.width - r) / 2, (img.height - r) / 2, r, r, 0, 0, n, n); photoData = c.toDataURL("image/jpeg", .82); $("#personImg").src = photoData; URL.revokeObjectURL(url); };
  img.src = url;
};
$("#personForm").onsubmit = e => {
  e.preventDefault();
  const name = $("#personName").value.trim(); if (!name) return;
  if (editing) { const p = db.people.find(x => x.id === editing); p.name = name; p.photo = photoData; }
  else db.people.push({ id: "p" + Date.now().toString(36), name, photo: photoData });
  save(); $("#personDlg").close(); render();
};
$("#peopleList").onclick = e => {
  const up = e.target.closest("[data-up-p]"), dn = e.target.closest("[data-dn-p]");
  if (up || dn) {
    const id = (up || dn).dataset.upP || (up || dn).dataset.dnP, i = db.people.findIndex(p => p.id === id), j = i + (up ? -1 : 1);
    if (j >= 0 && j < db.people.length) { [db.people[i], db.people[j]] = [db.people[j], db.people[i]]; save(); render(); }
    return;
  }
  const ed = e.target.closest("[data-edit-p]"), del = e.target.closest("[data-del-p]");
  if (ed) openPerson(ed.dataset.editP);
  if (del && confirm("¿Quitar a esta persona y sus marcas?")) {
    const id = del.dataset.delP; db.people = db.people.filter(p => p.id !== id);
    for (const k in db.marks) if (k.startsWith(id + "|")) delete db.marks[k];
    for (const w in db.vig) if (db.vig[w] === id) delete db.vig[w];
    save(); render();
  }
};

/* ---------- vigilante, códigos, respaldo ---------- */
$("#vigSel").onchange = e => { const w = weekKey(cursor); e.target.value ? db.vig[w] = e.target.value : delete db.vig[w]; save(); render(); };
$("#vigRand").onclick = () => {
  if (!db.people.length) return;
  const w = weekKey(cursor), prev = db.vig[w];
  const pool = db.people.filter(p => p.id !== prev); const list = pool.length ? pool : db.people;
  db.vig[w] = list[Math.floor(Math.random() * list.length)].id; save(); render();
};
$("#saveCodes").onclick = () => {
  const a = $("#codeAdmin").value.trim(), i = $("#codeInspector").value.trim();
  if ((a && a.length < 4) || (i && i.length < 4)) return alert("Cada contraseña debe tener al menos 4 caracteres (o dejarse vacía para no pedirla).");
  if (a && a === i) return alert("Las contraseñas deben ser distintas.");
  db.codes = { admin: a, inspector: i }; save(); alert("Guardado.");
};

$("#tbl").addEventListener("click", e => {
  const b = e.target.closest("[data-allok]"); if (!b || !canMark() || b.disabled) return;
  const d = b.dataset.allok, all = db.people.every(p => db.marks[p.id + "|" + d]?.type === "check");
  db.people.forEach(p => { const k = p.id + "|" + d; if (all) delete db.marks[k]; else if (!db.marks[k]) db.marks[k] = { type: "check", note: "" }; });
  save(); render();
});
$("#shuffle").onclick = () => { for (let i = db.people.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [db.people[i], db.people[j]] = [db.people[j], db.people[i]]; } save(); render(); };


/* ---------- Check List (ventana flotante) ---------- */
let ckOpen = false, ckAnchor = null;
function renderChecklist() {
  const list = db.checklist || [], ed = isAdmin();
  $("#ckList").innerHTML = list.length
    ? list.map((c, i) => ed
      ? `<li class="ed" style="--i:${i}"><span class="ck-num">${i + 1}</span><div class="ck-fields"><textarea rows="1" value="" data-ck="${i}" data-f="t" maxlength="140" placeholder="Criterio de inspección">${esc(c.t)}</textarea></div><button class="ck-x" data-ck-del="${i}" aria-label="Quitar">✕</button></li>`
      : `<li style="--i:${i}"><span class="ck-num">${i + 1}</span><b>${esc(c.t).replace(/\((opcional)\)/i, '<em>($1)</em>')}</b></li>`).join("")
    : `<li class="empty">Aún no hay elementos.</li>`;
  $("#ckAdd").hidden = !ed;
  autosizeCk();
}
// Los campos de texto crecen en alto para mostrar todo el texto (sin cortes ni desplazamiento)
function autosizeCk() {
  document.querySelectorAll("#ckList textarea").forEach(t => { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; });
}
addEventListener("resize", () => { if (ckOpen) autosizeCk(); });
function placeChecklist() { /* ahora la ventana va centrada en pantalla (CSS) */ }
function toggleChecklist(open, anchor) {
  ckOpen = open;
  if (open) { ckAnchor = anchor; renderChecklist(); placeChecklist(); }
  if (open) setTimeout(autosizeCk, 60);
  $("#ckPop").classList.toggle("open", open);
  $("#ckBack").classList.toggle("open", open);
  document.documentElement.classList.toggle("lock", open);
  if (ckAnchor) ckAnchor.classList.toggle("on", open);
}
document.addEventListener("click", e => {
  const b = e.target.closest(".ck-btn");
  if (b) { toggleChecklist(!(ckOpen && ckAnchor === b), b); return; }
  if (e.target.closest("#ckClose")) { toggleChecklist(false); return; }
  if (ckOpen && !e.target.closest("#ckPop")) toggleChecklist(false);
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && ckOpen) toggleChecklist(false); });
addEventListener("resize", () => { if (ckOpen) placeChecklist(); });
$("#ckList").addEventListener("input", e => { if (e.target.matches("textarea")) { e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; } });
$("#ckList").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("textarea")) { e.preventDefault(); e.target.blur(); } });
$("#ckList").addEventListener("change", e => {
  const i = e.target.dataset.ck; if (i === undefined || !isAdmin()) return;
  const f = e.target.dataset.f, v = e.target.value.trim();
  db.checklist[i][f] = v;
  if (f === "t" && !v) { db.checklist.splice(i, 1); renderChecklist(); }
  save();
});
$("#ckList").addEventListener("click", e => {
  const d = e.target.closest("[data-ck-del]"); if (!d || !isAdmin()) return;
  db.checklist.splice(+d.dataset.ckDel, 1); save(); renderChecklist();
});
$("#ckAdd").onclick = () => {
  if (!isAdmin()) return;
  db.checklist.push({ t: "Nuevo criterio" }); save(); renderChecklist();
  const ins = document.querySelectorAll("#ckList input"); const l = ins[ins.length - 1]; if (l) { l.focus(); l.select(); }
};

/* ---------- tema ---------- */
const setTheme = t => { document.documentElement.dataset.theme = t; localStorage.setItem("k_theme", t); document.querySelectorAll(".theme-btn").forEach(b => b.textContent = t === "dark" ? "☀︎" : "☾"); };
setTheme(localStorage.getItem("k_theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
document.querySelectorAll(".theme-btn").forEach(b => b.onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));

window.addEventListener("storage", e => { if (LOCAL && e.key === KEY && e.newValue) { db = JSON.parse(e.newValue); render(); } });
(async () => {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) throw 0;
  } catch {
    LOCAL = true; db = loadLocal(); localStorage.setItem(KEY, JSON.stringify(db));
    role = "guest";
  }
  showApp();
  if (LOCAL) ready();
})();
