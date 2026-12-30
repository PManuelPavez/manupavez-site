// fanMail.js — Panel → Fans → "Escribirles": redactar, ver, probar y mandar un mail a la lista.
// El envío real lo hace la Edge Function fans-broadcast (valida admin y no repite a nadie).
import { supabase } from "../data/supabaseClient.js";
import { nextDateMail } from "./dateMail.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LANG = { es: "Español", en: "Inglés" };
const FOOT = { es: "Te escribo porque pediste que te avise. <u>Darme de baja</u>", en: "You're getting this because you asked to hear about it. <u>Unsubscribe</u>" };
const KIND = { fecha: "Fecha", musica: "Música nueva" };
const ERR = {
  missing_subject: "Falta el asunto.",
  missing_body: "Falta el texto.",
  incomplete_button: "El botón necesita texto y link (o dejá los dos vacíos).",
  invalid_url: "El link del botón tiene que empezar con https://",
  no_recipients: "No hay nadie en la lista para ese tema e idioma.",
  count_changed: "La lista cambió recién. Revisá la cantidad y volvé a confirmar.",
  already_sent: "Este mail ya se había mandado.",
  unauthorized: "Se venció tu sesión. Volvé a entrar al panel.",
};
const errText = (e) => ERR[e] || `No se pudo: ${e || "sin conexión"}`;
const people = (n) => `${n} ${n === 1 ? "persona" : "personas"}`;

let fans = [];
let say = () => {};
let reload = async () => {};
let campaignId = crypto.randomUUID(); // mismo borrador = mismo id: un doble clic no manda dos veces

const audience = ({ kind, lang }) => fans.filter((f) => !f.unsubscribed_at && (f.lang || "es") === lang && (kind === "fecha" || f.wants_music)).length;

function read(form) {
  const v = (n) => form.elements[n].value.trim();
  return { kind: v("kind"), lang: v("lang"), subject: v("subject"), body: v("body"), cta_label: v("cta_label"), cta_url: v("cta_url") };
}
function problem(m) {
  if (!m.subject) return "missing_subject";
  if (!m.body) return "missing_body";
  if (Boolean(m.cta_label) !== Boolean(m.cta_url)) return "incomplete_button";
  if (m.cta_url && !/^https:\/\/\S+\.\S+/.test(m.cta_url)) return "invalid_url";
  return "";
}

async function call(payload) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { error: "unauthorized" };
  try {
    const res = await fetch(`${window.MP_SUPABASE.url}/functions/v1/fans-broadcast`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    return res.ok ? body : { ...body, error: body.error || `error ${res.status}` };
  } catch {
    // Se cortó la conexión: el envío pudo haber salido igual
    return { error: "network" };
  }
}

function paint() {
  const form = $("[data-fanmail-form]");
  const m = read(form);
  const n = audience(m);
  const other = audience({ kind: m.kind, lang: m.lang === "es" ? "en" : "es" });
  $("[data-fanmail-audience]").textContent = m.kind === "musica"
    ? `Llega a ${people(n)}: solo quienes aceptaron música nueva. Los de las entradas de Pergamino aceptaron solo fechas.`
    : `Llega a ${people(n)}: toda la lista activa en ${LANG[m.lang].toLowerCase()}.`;
  if (other) $("[data-fanmail-audience]").textContent += ` En ${LANG[m.lang === "es" ? "en" : "es"].toLowerCase()} hay ${people(other)} más: mandales su versión aparte.`;
  $("[data-fanmail-send]").textContent = `MANDAR A ${people(n).toUpperCase()}`;
  $("[data-fanmail-send]").disabled = n === 0;
  $("[data-fanmail-preview]").innerHTML = `
    <p class="fanmail-preview__subject">${esc(m.subject || "Asunto")}</p>
    ${(m.body || "Acá se ve el texto a medida que escribís.").split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`).join("")}
    ${m.cta_label ? `<p><span class="fanmail-preview__cta">${esc(m.cta_label)}</span></p>` : ""}
    <p>Manu</p>
    <p class="fanmail-preview__foot">${FOOT[m.lang]}</p>`;
}

async function loadHistory() {
  const box = $("[data-fanmail-history]");
  const [{ data: camps, error }, { data: sends, error: e2 }] = await Promise.all([
    supabase.from("fan_campaigns").select("id,kind,lang,subject,created_at").order("created_at", { ascending: false }).limit(20),
    supabase.from("fan_sends").select("campaign_id,status").limit(20000),
  ]);
  if (error || e2) { box.innerHTML = `<p class="admin-note">No se pudo cargar el historial.</p>`; return; }
  box.innerHTML = camps?.length ? `<ul class="fanmail-history">${camps.map((c) => {
    const mine = (sends || []).filter((s) => s.campaign_id === c.id);
    const num = (st) => mine.filter((s) => s.status === st).length;
    const failed = num("failed"), unsure = num("sending");
    return `<li><div><strong>${esc(c.subject)}</strong><small>${esc(KIND[c.kind])} · ${esc(LANG[c.lang])} · ${esc(new Date(c.created_at).toLocaleDateString("es-AR"))} · salió a ${people(num("sent"))}${failed ? ` · ${failed} sin salir` : ""}${unsure ? ` · ${unsure} sin confirmar` : ""}</small></div>
      ${failed || !mine.length ? `<button type="button" class="mp-btn ghost small" data-fanmail-retry="${esc(c.id)}">REINTENTAR</button>` : ""}</li>`;
  }).join("")}</ul>` : `<p class="admin-note">Todavía no mandaste ninguno.</p>`;
}

function report(r) {
  if (r.error && r.sent === undefined) {
    return say(r.error === "network" ? "Se cortó la conexión. Mirá en “Mails enviados” si salió antes de repetirlo." : errText(r.error), true);
  }
  if (!r.error) return say(`Listo: salió a ${people(r.sent)}.`);
  const parts = [`Salió a ${people(r.sent)}.`];
  if (r.failed) parts.push(`${r.failed} no salieron: podés reintentar.`);
  if (r.unknown) parts.push(`${r.unknown} sin confirmar: no se repiten para no duplicar.`);
  say(`${parts.join(" ")} (${r.error})`, true);
}

export function initFanMail(opts) {
  const form = $("[data-fanmail-form]");
  if (!form) return;
  say = opts.say;
  reload = opts.reload;
  form.addEventListener("input", paint);
  form.addEventListener("submit", (e) => e.preventDefault());

  // Completa el formulario con la próxima fecha (en el idioma elegido). No manda nada.
  $("[data-fanmail-next]").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await fetch("eventos.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const mail = nextDateMail(await res.json(), form.elements.lang.value);
      if (!mail) return say("No hay ninguna fecha próxima cargada.", true);
      const now = read(form);
      if ((now.subject || now.body) && !confirm("¿Reemplazar lo que ya escribiste?")) return;
      for (const [name, value] of Object.entries(mail)) form.elements[name].value = value;
      paint();
      say("Mail armado. Revisalo y mandate una prueba.");
    } catch {
      say("No se pudieron leer las fechas. Probá de nuevo.", true);
    } finally {
      btn.disabled = false;
    }
  });

  $("[data-fanmail-test]").addEventListener("click", async (e) => {
    const m = read(form);
    const p = problem(m);
    if (p) return say(errText(p), true);
    const btn = e.currentTarget;
    btn.disabled = true;
    const r = await call({ action: "test", ...m });
    btn.disabled = false;
    if (r.error) say(errText(r.error), true);
    else say("Te mandé una prueba a tu mail.");
  });

  $("[data-fanmail-send]").addEventListener("click", async (e) => {
    const m = read(form);
    const p = problem(m);
    if (p) return say(errText(p), true);
    const btn = e.currentTarget;
    const n = audience(m);
    if (!confirm(`¿Mandar “${m.subject}” a ${people(n)} (${LANG[m.lang].toLowerCase()})?\n\nNo se puede deshacer.`)) return;
    btn.disabled = true;
    btn.textContent = "MANDANDO…";
    const r = await call({ action: "send", id: campaignId, expected: n, ...m });
    if (r.sent !== undefined) {
      form.reset();
      campaignId = crypto.randomUUID();
    }
    report(r);
    await reload().catch(() => {});
    await loadHistory();
    paint();
  });

  $("[data-fanmail-history]").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-fanmail-retry]");
    if (!btn || !confirm("¿Reintentar con quienes no lo recibieron?")) return;
    btn.disabled = true;
    report(await call({ action: "retry", id: btn.dataset.fanmailRetry }));
    await loadHistory();
  });
}

export function setFanMailList(list) {
  fans = list;
  if (!$("[data-fanmail-form]")) return;
  paint();
  loadHistory().catch(() => {});
}
