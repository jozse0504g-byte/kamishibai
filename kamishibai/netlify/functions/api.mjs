// API de Kamishibai — Netlify Functions v2 + Netlify Blobs.
// Perfiles:
//  - guest (espectador): SOLO recibe conteos por día. Nunca nombres, fotos, notas ni marcas por persona.
//  - inspector: ve nombres y puede poner ✓/✕ (marcas) y cambiar el color de la portada. Nada más.
//  - admin: acceso total.
// Las contraseñas de inspector/admin son opcionales: vacío = entra sin contraseña (por ahora).
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

const DEFAULT_CHECKLIST = [
  { t: "Termo limpio" },
  { t: "Área libre de residuos" },
  { t: "Bolsas dobladas y/o desechadas" },
  { t: "Orden de documentos y objetos" },
  { t: "Superficie libre de alimentos" },
  { t: "Cumplimiento del horario de corte" },
  { t: "Silla en su lugar (opcional)" },
];
// Acepta formato nuevo {t,d} y el anterior (texto simple / lista de ejemplo vieja).
function normCk(a) {
  if (!Array.isArray(a)) return DEFAULT_CHECKLIST.map(x => ({ ...x }));
  if (a.length && a.every(x => typeof x === "string") && a[0] === "Escritorio limpio y ordenado") return DEFAULT_CHECKLIST.map(x => ({ ...x }));
  return a.slice(0, 60).map(x => typeof x === "string" ? { t: x.slice(0, 100) } : { t: String(x?.t || "").slice(0, 100), d: String(x?.d || "").slice(0, 300) }).filter(x => x.t);
}
const store = () => getStore({ name: "kamishibai", consistency: "strong" });
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function getDB(s) {
  let d = await s.get("db", { type: "json" });
  if (!d) {
    d = {
      version: 1, people: [], marks: {}, vig: {}, texts: {},
      codes: { admin: process.env.ADMIN_CODE || "potato", inspector: process.env.INSPECTOR_CODE || "pato" },
    };
    await s.setJSON("db", d);
  }
  d.codes = { admin: "", inspector: "", ...(d.codes || {}) };
  d.checklist = normCk(d.checklist);
  return d;
}
async function getSecret(s) {
  let k = await s.get("secret");
  if (!k) { k = crypto.randomBytes(32).toString("hex"); await s.set("secret", k); }
  return k;
}
const hmac = (secret, msg) => crypto.createHmac("sha256", secret).update(msg).digest("hex");
const sign = (secret, role) => {
  const p = `${role}.${Date.now() + 1000 * 60 * 60 * 24 * 30}`;
  return `${p}.${hmac(secret, p)}`;
};
function verify(secret, token) {
  const [role, exp, sig] = (token || "").split(".");
  if (!role || !exp || !sig) return null;
  const good = hmac(secret, `${role}.${exp}`);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  if (Number(exp) < Date.now()) return null;
  return role === "admin" || role === "inspector" ? role : null;
}

// Semana actual (lunes a domingo) en la zona horaria del equipo.
const TZ = process.env.TZ_NAME || "America/Bogota";
function currentWeek() {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date()).split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const s = new Date(t); s.setUTCDate(s.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  const e = new Date(s); e.setUTCDate(e.getUTCDate() + 6);
  const f = x => x.toISOString().slice(0, 10);
  return [f(s), f(e), f(s)]; // inicio, fin, clave de semana
}
const inWeek = (k, [s, e]) => { const d = k.split("|")[1]; return d >= s && d <= e; };

// Espectador: solo totales por día.
function guestView(db) {
  const counts = {};
  for (const k in db.marks) {
    const d = k.split("|")[1];
    const c = (counts[d] ||= { ok: 0, bad: 0 });
    db.marks[k].type === "check" ? c.ok++ : c.bad++;
  }
  return { counts, texts: db.texts || {}, checklist: db.checklist };
}

// Marcas válidas: solo de personas existentes, con tipo y nota acotados.
function cleanMarks(marks, people) {
  const ids = new Set(people.map(p => p.id));
  const out = {};
  for (const k in marks || {}) {
    const [id, d] = k.split("|");
    const m = marks[k];
    if (ids.has(id) && /^\d{4}-\d{2}-\d{2}$/.test(d) && m && (m.type === "check" || m.type === "cross"))
      out[k] = { type: m.type, note: String(m.note || "").slice(0, 300) };
  }
  return out;
}

export default async (req) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const s = store();
  const secret = await getSecret(s);

  if (path === "/api/login" && req.method === "POST") {
    const { role, code } = await req.json().catch(() => ({}));
    if (role !== "admin" && role !== "inspector") return json({ error: "Perfil inválido" }, 400);
    const db = await getDB(s);
    const required = db.codes[role] || "";
    if (!required || (typeof code === "string" && code === required)) return json({ role, token: sign(secret, role) });
    if (code) await new Promise(r => setTimeout(r, 600)); // frena fuerza bruta
    return json({ error: "Contraseña requerida", needCode: true }, 401);
  }

  if (path === "/api/state") {
    const role = verify(secret, (req.headers.get("authorization") || "").replace(/^Bearer /, "")) || "guest";
    const db = await getDB(s);

    if (req.method === "GET") {
      if (url.searchParams.get("v") === String(db.version) && url.searchParams.get("r") === role) return json({ unchanged: true });
      let body;
      if (role === "admin") body = { people: db.people, marks: db.marks, vig: db.vig, texts: db.texts, codes: db.codes, checklist: db.checklist };
      else if (role === "inspector") {
        // El inspector solo ve la semana actual.
        const wk = currentWeek(), marks = {};
        for (const k in db.marks) if (inWeek(k, wk)) marks[k] = db.marks[k];
        body = { people: db.people, marks, vig: db.vig[wk[2]] ? { [wk[2]]: db.vig[wk[2]] } : {}, texts: db.texts, checklist: db.checklist };
      }
      else body = guestView(db);
      return json({ role, version: db.version, db: body });
    }

    if (req.method === "PUT") {
      if (role === "guest") return json({ error: "Solo lectura" }, 403);
      const raw = await req.text();
      if (raw.length > 4_000_000) return json({ error: "Demasiado grande" }, 413);
      let b; try { b = JSON.parse(raw); } catch { return json({ error: "JSON inválido" }, 400); }
      const n = b.db;
      if (!n || typeof n.marks !== "object") return json({ error: "Datos inválidos" }, 400);
      if (b.baseVersion !== db.version) return json({ error: "Conflicto", version: db.version }, 409);

      let next;
      if (role === "inspector") {
        // El inspector solo puede cambiar las marcas de la semana actual y el color de la portada.
        const wk = currentWeek(), kept = {};
        for (const k in db.marks) if (!inWeek(k, wk)) kept[k] = db.marks[k];
        const incoming = cleanMarks(n.marks, db.people);
        for (const k in incoming) if (!inWeek(k, wk)) delete incoming[k];
        const texts = { ...db.texts };
        if (n.texts && typeof n.texts.coverPalette === "string") texts.coverPalette = n.texts.coverPalette.slice(0, 20);
        next = { ...db, version: db.version + 1, marks: { ...kept, ...incoming }, texts };
      } else {
        if (!Array.isArray(n.people)) return json({ error: "Datos inválidos" }, 400);
        const a = String(n.codes?.admin || ""), i = String(n.codes?.inspector || "");
        if ((a && a.length < 4) || (i && i.length < 4) || (a && a === i)) return json({ error: "Contraseñas inválidas" }, 400);
        const people = n.people.map(p => ({ id: String(p.id), name: String(p.name || ""), photo: String(p.photo || "") }));
        next = {
          version: db.version + 1, people,
          marks: cleanMarks(n.marks, people), vig: n.vig || {}, texts: n.texts || {},
          checklist: normCk(n.checklist ?? db.checklist),
          codes: { admin: a, inspector: i },
        };
      }
      await s.setJSON("db", next);
      return json({ version: next.version });
    }
  }
  return json({ error: "No encontrado" }, 404);
};

export const config = { path: ["/api/login", "/api/state"] };
