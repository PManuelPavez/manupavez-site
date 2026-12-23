// adminWaitlist.js — Panel → Lista de espera (lab_waitlist): quién espera lugar en un plan y escribirles.
// El envío real lo hace la Edge Function waitlist-mail (valida admin y cupos, y no repite a nadie).
import { supabase } from "../data/supabaseClient.js";
import { seats } from "../data/seats.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STATUS = { espera: "Esperando", entro: "Entró", quitado: "Ya no espera" };
const people = (n) => `${n} ${n === 1 ? "persona" : "personas"}`;
const day = (d) => new Date(d).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });
const usd = (n) => `USD ${Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 })}`;
const buyUrl = (slug) => `https://manupavez.com/shop.html?comprar=${encodeURIComponent(slug)}`;
const ERR = {
  missing_subject: "Falta el asunto.",
  missing_body: "Falta el texto.",
  incomplete_button: "El botón necesita texto y link (o dejá los dos vacíos).",
  invalid_url: "El link del botón tiene que empezar con https://",
  no_recipients: "No hay nadie esperando ese plan.",
  no_seats: "Ese plan sigue completo en la web. Primero liberá el lugar en “Productos y servicios”.",
  count_changed: "La lista cambió recién. Revisá la cantidad y volvé a confirmar.",
  already_sent: "Este mail ya se había mandado.",
  unauthorized: "Se venció tu sesión. Volvé a entrar al panel.",
};
const errText = (e) => ERR[e] || `No se pudo: ${e || "sin conexión"}`;

let list = [];
let plans = [];
let say = () => {};
let setCount = () => {};
let mailId = crypto.randomUUID(); // mismo borrador = mismo id: un doble clic no manda dos veces

const form = () => $("[data-wait-form]");
const planOf = (slug) => plans.find((p) => p.slug === slug);
const planName = (slug) => planOf(slug)?.name || slug;
const waiting = (slug) => list.filter((w) => w.plan_slug === slug && w.status === "espera").length;

// Textos de arranque: Manu los edita antes de mandar. "otro:<slug>" ofrece un plan que sí tiene lugar.
function draft(slug, choice) {
  const p = planOf(slug);
  if (!p) return { subject: "", body: "", cta_label: "", cta_url: "" };
  const alt = choice.startsWith("otro:") && planOf(choice.slice(5));
  if (alt) {
    return {
      subject: `Mientras esperás tu lugar en ${p.name}`,
      body: `Hola:\n\nTe anotaste para entrar a ${p.name} y por ahora sigue completo. Si no querés esperar, hoy tengo lugar en ${alt.name} (${usd(alt.price_usd)} por mes).\n\n${alt.description ? `${alt.description}\n\n` : ""}Si preferís seguir esperando, no hace falta que hagas nada: te aviso cuando se libere.`,
      cta_label: `Ver ${alt.name}`,
      cta_url: "https://manupavez.com/clinicas.html",
    };
  }
  return {
    subject: `Se liberó un lugar en ${p.name}`,
    body: `Hola:\n\nTe anotaste para que te avise, y se liberó un lugar en ${p.name} (${usd(p.price_usd)} por mes).\n\nLe estoy escribiendo a toda la lista de espera, así que el lugar es de quien lo tome primero.\n\nSi tenés una duda antes de entrar, respondé este mail.`,
    cta_label: "Quiero mi lugar",
    cta_url: buyUrl(slug),
  };
}

function fillKinds() {
  const f = form();
  const slug = f.elements.plan.value;
  const alts = plans.filter((p) => p.slug !== slug && p.active && !seats(p).soldOut);
  f.elements.kind.innerHTML = `<option value="lugar">Se liberó un lugar</option>${alts.map((p) => `<option value="otro:${esc(p.slug)}">Ofrecerles ${esc(p.name)}</option>`).join("")}`;
  // Con el plan completo, lo que hoy se puede mandar es la otra propuesta
  if (alts.length && seats(planOf(slug)).soldOut) f.elements.kind.value = `otro:${alts[0].slug}`;
}
function fillDraft() {
  const f = form();
  Object.entries(draft(f.elements.plan.value, f.elements.kind.value)).forEach(([k, v]) => { f.elements[k].value = v; });
  mailId = crypto.randomUUID();
  paint();
}

function read() {
  const v = (n) => form().elements[n].value.trim();
  return { plan: v("plan"), kind: v("kind").startsWith("otro") ? "otro" : "lugar", subject: v("subject"), body: v("body"), cta_label: v("cta_label"), cta_url: v("cta_url") };
}
function problem(m) {
  if (!m.subject) return "missing_subject";
  if (!m.body) return "missing_body";
  if (Boolean(m.cta_label) !== Boolean(m.cta_url)) return "incomplete_button";
  if (m.cta_url && !/^https:\/\/\S+\.\S+/.test(m.cta_url)) return "invalid_url";
  return "";
}
const blocked = (m) => m.kind === "lugar" && seats(planOf(m.plan)).soldOut;

function paint() {
  const m = read();
  const n = waiting(m.plan);
  $("[data-wait-audience]").textContent = blocked(m)
    ? `${planName(m.plan)} sigue completo en la web. Cuando alguien deje su lugar, bajá los cupos tomados en “Productos y servicios” y volvé acá para avisar.`
    : n ? `Llega a ${people(n)} que ${n === 1 ? "espera" : "esperan"} ${planName(m.plan)}.` : `Todavía no hay nadie esperando ${planName(m.plan)}.`;
  const send = $("[data-wait-send]");
  send.textContent = `MANDAR A ${people(n).toUpperCase()}`;
  send.disabled = n === 0 || blocked(m);
  $("[data-wait-preview]").innerHTML = `
    <p class="fanmail-preview__subject">${esc(m.subject || "Asunto")}</p>
    ${(m.body || "Acá se ve el texto a medida que escribís.").split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`).join("")}
    ${m.cta_label ? `<p><span class="fanmail-preview__cta">${esc(m.cta_label)}</span></p>` : ""}
    <p>Manu</p>
    <p class="fanmail-preview__foot">Te escribo porque te anotaste en la lista de espera de ${esc(planName(m.plan))}. Si ya no querés esperar, respondé este mail y te saco.</p>`;
}

function renderList() {
  const all = $("[data-wait-all]").checked;
  const active = list.filter((w) => w.status === "espera");
  const rows = all ? list : active;
  setCount("lista-espera", active.length, "esperando lugar");
  $("[data-wait-count]").textContent = `${people(active.length)} esperando`;
  $("[data-wait-rows]").innerHTML = rows.length ? rows.map((w) => `<tr${w.status === "espera" ? "" : ' class="is-off"'}>
      <th scope="row">${esc(w.name)}<small><a href="mailto:${esc(encodeURIComponent(w.email))}">${esc(w.email)}</a></small></th>
      <td>${esc(planName(w.plan_slug))}</td>
      <td class="admin-cell-msg">${esc(w.message || "—")}</td>
      <td>${esc(day(w.created_at))}</td>
      <td><select data-wait-status="${esc(w.id)}" aria-label="Estado de ${esc(w.name)}">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === w.status ? " selected" : ""}>${v}</option>`).join("")}</select></td>
    </tr>`).join("")
    : `<tr><td colspan="5" class="admin-empty">${list.length ? "Ya no queda nadie esperando." : "Todavía no se anotó nadie. Los pedidos anteriores a esta sección están en Consultas y en tu mail."}</td></tr>`;
}

async function loadHistory() {
  const box = $("[data-wait-history]");
  const [{ data: mails, error }, { data: sends, error: e2 }] = await Promise.all([
    supabase.from("lab_waitlist_mails").select("id,plan_slug,subject,created_at").order("created_at", { ascending: false }).limit(20),
    supabase.from("lab_waitlist_sends").select("mail_id,status").limit(5000),
  ]);
  if (error || e2) { box.innerHTML = `<p class="admin-note">No se pudo cargar el historial.</p>`; return; }
  box.innerHTML = mails?.length ? `<ul class="fanmail-history">${mails.map((c) => {
    const mine = (sends || []).filter((s) => s.mail_id === c.id);
    const num = (st) => mine.filter((s) => s.status === st).length;
    const failed = num("failed"), unsure = num("sending");
    return `<li><div><strong>${esc(c.subject)}</strong><small>${esc(planName(c.plan_slug))} · ${esc(day(c.created_at))} · salió a ${people(num("sent"))}${failed ? ` · ${failed} sin salir` : ""}${unsure ? ` · ${unsure} sin confirmar` : ""}</small></div>
      ${failed || !mine.length ? `<button type="button" class="mp-btn ghost small" data-wait-retry="${esc(c.id)}">REINTENTAR</button>` : ""}</li>`;
  }).join("")}</ul>` : `<p class="admin-note">Todavía no mandaste ninguno.</p>`;
}

async function call(payload) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { error: "unauthorized" };
  try {
    const res = await fetch(`${window.MP_SUPABASE.url}/functions/v1/waitlist-mail`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    return res.ok ? body : { ...body, error: body.error || `error ${res.status}` };
  } catch {
    return { error: "network" }; // se cortó la conexión: pudo haber salido igual
  }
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

async function fetchAll() {
  const [w, p] = await Promise.all([
    supabase.from("lab_waitlist").select("id,name,email,plan_slug,message,status,created_at").order("created_at").limit(1000),
    supabase.from("products").select("slug,name,description,price_usd,active,seats_total,seats_taken,sort").eq("category", "mentorias").order("sort"),
  ]);
  if (w.error || p.error) throw w.error || p.error;
  list = w.data || [];
  plans = p.data || [];
}

export async function loadWaitlist() {
  $("[data-wait]").hidden = false;
  try { await fetchAll(); } catch (e) {
    $("[data-wait-rows]").innerHTML = `<tr><td colspan="5" class="admin-empty">No se pudo cargar la lista.</td></tr>`;
    form().hidden = true;
    throw e;
  }
  renderList();
  // Primero los planes con gente esperando; si no hay nadie, los completos
  const options = plans.filter((p) => waiting(p.slug) || seats(p).soldOut).sort((a, b) => waiting(b.slug) - waiting(a.slug));
  form().hidden = !options.length;
  if (options.length) {
    form().elements.plan.innerHTML = options.map((p) => `<option value="${esc(p.slug)}">${esc(p.name)} (${waiting(p.slug)})</option>`).join("");
    fillKinds();
    fillDraft();
  }
  await loadHistory();
}

export function initWaitlist(opts) {
  ({ say, setCount } = opts);
  const f = form();
  $("[data-wait-all]").addEventListener("change", renderList);
  f.addEventListener("submit", (e) => e.preventDefault());
  f.addEventListener("input", (e) => { if (e.target.tagName !== "SELECT") paint(); });
  f.elements.plan.addEventListener("change", () => { fillKinds(); fillDraft(); });
  f.elements.kind.addEventListener("change", fillDraft);

  $("[data-wait-rows]").addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-wait-status]");
    const w = sel && list.find((x) => x.id === sel.dataset.waitStatus);
    if (!w) return;
    sel.disabled = true;
    const { data, error } = await supabase.from("lab_waitlist").update({ status: sel.value }).eq("id", w.id).select("id");
    if (error || !data?.length) {
      sel.disabled = false;
      sel.value = w.status;
      say(`No se pudo guardar: ${error?.message || "volvé a entrar al panel"}`, true);
      return;
    }
    w.status = sel.value;
    say(`${w.name}: ${STATUS[w.status].toLowerCase()}.`);
    renderList();
    if (!f.hidden) paint();
  });

  $("[data-wait-test]").addEventListener("click", async (e) => {
    const m = read();
    const p = problem(m);
    if (p) return say(errText(p), true);
    const btn = e.currentTarget;
    btn.disabled = true;
    const r = await call({ action: "test", ...m });
    btn.disabled = false;
    if (r.error) say(errText(r.error), true);
    else say("Te mandé una prueba a tu mail.");
  });

  $("[data-wait-send]").addEventListener("click", async (e) => {
    const m = read();
    const p = problem(m);
    if (p) return say(errText(p), true);
    const n = waiting(m.plan);
    if (!confirm(`¿Mandar “${m.subject}” a ${people(n)} de la lista de ${planName(m.plan)}?\n\nNo se puede deshacer.`)) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "MANDANDO…";
    const r = await call({ action: "send", id: mailId, expected: n, ...m });
    report(r);
    if (r.sent !== undefined || r.error === "count_changed" || r.error === "no_seats") {
      const keep = r.sent === undefined ? { ...m, kind: f.elements.kind.value } : null; // si no salió, no perder lo que escribió
      await loadWaitlist().catch(() => {});
      if (keep && !f.hidden) ["plan", "kind", "subject", "body", "cta_label", "cta_url"].forEach((k) => { f.elements[k].value = keep[k]; });
    } else await loadHistory();
    if (!f.hidden) paint();
  });

  $("[data-wait-history]").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-wait-retry]");
    if (!btn || !confirm("¿Reintentar con quienes no lo recibieron?")) return;
    btn.disabled = true;
    report(await call({ action: "retry", id: btn.dataset.waitRetry }));
    await loadHistory();
  });
}
