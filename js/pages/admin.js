// admin.js — Panel del Lab: alumnos (acceso, PIN, seguimiento), sync con Notion,
// shop (precios, links de pago con precio especial) y pedidos.
// El navegador no decide nada: si no sos admin, RLS devuelve vacío y la
// Edge Function responde 401. Esta página solo pinta lo que la base permite.
import { supabase, hasSupabase } from "../data/supabaseClient.js";
import {
  isAdmin, adminListStudents, adminUpdateStudent, adminSetMembership,
  adminLastSync, adminRunSync, membershipIsActive,
  adminSetStudentPin, adminClearStudentPin, adminSetMyPin, adminPinOverview,
  adminListProducts, adminUpdateProduct, adminSaveProduct, adminListOrders, adminCreatePaymentLink,
  adminMarkOrderPaid, adminCancelOrder, adminSetSessionDate, adminNotifyPortal, adminAssignPlanOrder,
} from "../data/lab.js";
import { loadStatsSources, computeStats } from "../data/siteStats.js";
import { initFanMail, setFanMailList } from "../features/fanMail.js";
import { loadTraffic, fetchTraffic, trendText } from "../features/adminTraffic.js";
import { initBookings, loadBookings } from "../features/adminBooking.js";
import { initWaitlist, loadWaitlist } from "../features/adminWaitlist.js";
import { initMusic, loadMusic } from "../features/adminMusic.js";
import { skipThisDevice } from "../core/analytics.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (d) => (d ? new Date(d).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
const fmtDateOnly = (d) => {
  if (!d) return "—";
  const [y, m, day] = String(d).slice(0, 10).split("-");
  return `${day}/${m}/${y}`;
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Los links los cargan los alumnos: solo https, siempre escapados
const safeHref = (u) => { try { const x = new URL(u); return x.protocol === "https:" ? x.href : ""; } catch { return ""; } };

// Días desde una fecha (aaaa-mm-dd) hasta hoy, en Argentina
function daysSince(isoDate) {
  if (!isoDate) return null;
  const today = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  return Math.round((Date.parse(today) - Date.parse(String(isoDate).slice(0, 10))) / 86400_000);
}
const agoLabel = (n) => (n == null ? "" : n <= 0 ? "hoy" : n === 1 ? "hace 1 día" : `hace ${n} días`);

// Detalles abiertos (sesiones) que sobreviven a la recarga de la tabla
const openSessions = new Set();

function renderSessions(st) {
  const list = st.sessions.list || [];
  if (!list.length) return "";
  return `
    <details class="admin-sessions" data-sessions-of="${esc(st.id)}"${openSessions.has(st.id) ? " open" : ""}>
      <summary>Ver sesiones (${list.length})</summary>
      <ul>${list.map((s) => `
        <li data-session-id="${esc(s.id)}">
          <span class="admin-sessions__num">Sesión ${esc(s.number ?? "")}</span>
          <form class="admin-sessions__form" data-session-date-form>
            <input type="date" value="${esc(s.date || "")}" aria-label="Fecha de la sesión ${esc(s.number ?? "")}" />
            <button type="submit" class="mp-btn ghost small">GUARDAR</button>
          </form>
          <small>${s.session_date_manual
            ? `Fecha cargada a mano · <button type="button" class="admin-linkbtn" data-act="clear-session-date" data-session="${esc(s.id)}">usar la de Notion${s.session_date ? ` (${fmtDateOnly(s.session_date)})` : ""}</button>`
            : s.session_date ? "Fecha automática (de Notion)" : "Sin fecha"}</small>
        </li>`).join("")}</ul>
    </details>`;
}

function renderTracks(tracks) {
  if (!tracks.length) return "";
  return `
    <details class="admin-tracks">
      <summary>Ver tracks</summary>
      <ul>${tracks.map((t) => {
        const href = safeHref(t.url);
        return `<li>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(t.title)}</a>` : esc(t.title)} <span>${fmt(t.created_at)}</span></li>`;
      }).join("")}</ul>
    </details>`;
}

const msg = $("[data-admin-msg]");
const rowsEl = $("[data-admin-rows]");
const tableWrap = $("[data-admin-table]");
const actions = $("[data-admin-actions]");
const syncBtn = $("[data-sync]");
const syncStatus = $("[data-sync-status]");
const pinbar = $("[data-admin-pinbar]");
const myPinForm = $("[data-my-pin-form]");
const myPinState = $("[data-my-pin-state]");
const pinSecurity = $("[data-pin-security]");

let pinInfo = { students_with_pin: [], admin_pin: false, failures_1h: 0, global_locked: false };

// Aviso flotante abajo: se ve desde cualquier sección. Los que no son error se van solos.
let sayTimer = 0;
function say(text, isError = false) {
  clearTimeout(sayTimer);
  msg.textContent = text;
  msg.classList.toggle("is-error", isError);
  msg.classList.toggle("is-toast", Boolean(text));
  msg.hidden = !text;
  if (text && !isError) sayTimer = setTimeout(() => say(""), 6000);
}

function accessLabel(st) {
  const m = st.membership;
  if (st.status !== "active") return { text: "Inactivo", cls: "off" };
  if (!st.email) return { text: "Sin email", cls: "off" };
  if (membershipIsActive(m)) return { text: "Activo", cls: "on" };
  if (m?.status === "active") return { text: "Vencido", cls: "warn" };
  if (m?.status === "past_due") return { text: "Pago pendiente", cls: "warn" };
  return { text: "Revocado", cls: "off" };
}

function renderRow(st) {
  const a = accessLabel(st);
  const last = st.sessions.last;
  const active = membershipIsActive(st.membership);
  const hasPin = pinInfo.students_with_pin.includes(st.id);
  return `
    <tr data-id="${esc(st.id)}">
      <th scope="row">${esc(st.full_name)}
        <small>${st.sessions.count} sesiones · ${st.missions.done}/${st.missions.total} misiones · ${st.tracks.length} tracks</small>
        <a class="admin-preview" href="alumnos.html?ver=${esc(st.id)}" target="_blank" rel="noopener">Ver su página →</a>
        ${renderSessions(st)}
        ${renderTracks(st.tracks)}</th>
      <td>
        <form class="admin-email" data-email-form>
          <input type="email" value="${esc(st.email || "")}" placeholder="email@alumno.com" aria-label="Email de ${esc(st.full_name)}" required />
          <button type="submit" class="mp-btn ghost small">GUARDAR</button>
        </form>
        ${st.email ? `<small>${st.user_id ? "Ya ingresó" : "Nunca ingresó"}</small>` : ""}
      </td>
      <td>
        <form class="admin-pin" data-pin-form>
          <input type="password" inputmode="numeric" autocomplete="new-password" maxlength="6" pattern="[0-9]{6}"
            placeholder="${hasPin ? "••••••" : "6 números"}" aria-label="Nuevo PIN de ${esc(st.full_name)}" ${st.email ? "" : "disabled"} />
          <button type="submit" class="mp-btn ghost small" ${st.email ? "" : "disabled"}>${hasPin ? "CAMBIAR" : "ASIGNAR"}</button>
        </form>
        <small>${hasPin ? `PIN asignado · <button type="button" class="admin-linkbtn" data-act="clear-pin">quitar</button>` : st.email ? "Sin PIN" : "Cargá el email primero"}</small>
      </td>
      <td><span class="admin-pill admin-pill--${a.cls}">${a.text}</span></td>
      <td>${fmt(st.membership?.current_period_end)}</td>
      <td>${last ? `Sesión ${esc(last.number)} · ${fmtDateOnly(last.date)}${last.date ? `<small class="${daysSince(last.date) > 14 ? "admin-late" : ""}">${agoLabel(daysSince(last.date))}</small>` : ""}` : "—"}</td>
      <td class="admin-actions">
        ${st.status === "active" ? `
          <button type="button" class="mp-btn primary small" data-act="extend">${active ? "+30 DÍAS" : "ACTIVAR 30 DÍAS"}</button>
          ${active ? `<button type="button" class="mp-btn danger small" data-act="revoke">REVOCAR</button>` : ""}
          <button type="button" class="mp-btn ghost small" data-act="notify-portal" ${st.email ? "" : "disabled title=\"Cargá el email primero\""}>AVISAR QUE ACTUALICÉ SU PORTAL</button>
          <button type="button" class="admin-linkbtn admin-deactivate" data-act="deactivate">pasar a inactivo</button>`
        : `<button type="button" class="mp-btn ghost small" data-act="reactivate">REACTIVAR</button>`}
      </td>
    </tr>`;
}

let students = [];

// Activos arriba; inactivos en una sección plegada (no se borra nada de ellos)
const inactiveToggle = $("[data-inactive-toggle]");
const inactiveRowsEl = $("[data-admin-inactive]");
const inactiveBtn = $("[data-toggle-inactive]");
let showInactive = false;

function paintInactiveToggle(count) {
  inactiveToggle.hidden = count === 0;
  inactiveRowsEl.hidden = !showInactive || count === 0;
  inactiveBtn.textContent = `${showInactive ? "▾" : "▸"} Inactivos (${count})`;
  inactiveBtn.setAttribute("aria-expanded", String(showInactive));
}
inactiveBtn.addEventListener("click", () => {
  showInactive = !showInactive;
  paintInactiveToggle(inactiveRowsEl.children.length);
});

async function loadStudents() {
  students = await adminListStudents();
  const active = students.filter((s) => s.status === "active");
  const inactive = students.filter((s) => s.status !== "active");
  rowsEl.innerHTML = active.length
    ? active.map(renderRow).join("")
    : `<tr><td colspan="7">${students.length ? "No hay alumnos activos." : "Todavía no hay alumnos. Corré la sincronización con Notion."}</td></tr>`;
  inactiveRowsEl.innerHTML = inactive.map(renderRow).join("");
  paintInactiveToggle(inactive.length);
  tableWrap.hidden = false;
}

async function loadPins() {
  pinInfo = await adminPinOverview();
  myPinState.textContent = pinInfo.admin_pin ? "Asignado" : "Sin asignar";
  pinSecurity.textContent = pinInfo.global_locked
    ? `⚠ Acceso por PIN pausado: ${pinInfo.failures_1h} intentos fallidos en la última hora. Se reactiva solo en menos de 1 hora; mientras tanto, los alumnos entran con su email.`
    : `Intentos fallidos en la última hora: ${pinInfo.failures_1h} de 20 permitidos.`;
  pinSecurity.classList.toggle("is-error", Boolean(pinInfo.global_locked));
}

async function reloadAll() {
  await loadPins().catch(() => {});
  await loadStudents();
}

async function loadSync() {
  const run = await adminLastSync();
  if (!run) { syncStatus.textContent = "Sin sincronizaciones todavía"; return; }
  const when = new Date(run.started_at).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
  if (!run.finished_at) syncStatus.textContent = `Sincronizando… (${when})`;
  else if (run.ok) syncStatus.textContent = `Último sync ${when} · ${run.stats?.sessions_updated ?? 0} actualizadas${run.stats?.partial ? " (parcial)" : ""}`;
  else syncStatus.textContent = `Último sync ${when} falló: ${run.error || "error"}`;
}

function addDays(base, days) {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

// Los eventos de las filas se escuchan en toda la tabla (activos e inactivos)
tableWrap.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const id = btn.closest("tr")?.dataset.id;
  const st = students.find((s) => s.id === id);
  if (!st) return;

  btn.disabled = true;
  try {
    if (btn.dataset.act === "extend") {
      if (!st.email) throw new Error("Primero cargá el email del alumno.");
      // Si sigue vigente, suma 30 días al vencimiento actual; si no, desde hoy
      const cur = st.membership?.current_period_end;
      const base = cur && new Date(cur) > new Date() && st.membership?.status === "active" ? cur : new Date();
      await adminSetMembership(id, { status: "active", current_period_end: addDays(base, 30) });
      say(`${st.full_name}: acceso activo hasta ${fmt(addDays(base, 30))}.`);
    } else if (btn.dataset.act === "notify-portal") {
      if (!st.email) throw new Error("Primero cargá el email del alumno.");
      const note = prompt(`Aviso a ${st.full_name}: «Actualicé tu portal».\n\nNota opcional (la ve en el mail). Dejala vacía si no hace falta:`, "");
      if (note === null) return;
      const out = await adminNotifyPortal(id, note.trim().slice(0, 500));
      if (out?.result !== "queued") throw new Error("No se pudo encolar el aviso.");
      say(`${st.full_name}: le llega el mail en unos minutos.`);
      return;
    } else if (btn.dataset.act === "reactivate") {
      await adminUpdateStudent(id, { status: "active" });
      say(`${st.full_name}: vuelve a la lista de activos. Si va a tomar clases, activale el acceso.`);
    } else if (btn.dataset.act === "deactivate") {
      await adminUpdateStudent(id, { status: "inactive" });
      say(`${st.full_name}: pasó a inactivos. Sus sesiones e historial quedan guardados.`);
    } else if (btn.dataset.act === "clear-session-date") {
      await adminSetSessionDate(btn.dataset.session, null);
      say(`${st.full_name}: la sesión vuelve a usar la fecha de Notion.`);
    } else if (btn.dataset.act === "clear-pin") {
      if (!confirm(`¿Quitar el PIN de ${st.full_name}? Solo va a poder entrar con su email.`)) return;
      await adminClearStudentPin(id);
      say(`${st.full_name}: PIN quitado.`);
    } else if (btn.dataset.act === "revoke") {
      if (!confirm(`¿Revocar el acceso de ${st.full_name}? Deja de ver sus sesiones y el material al instante.`)) return;
      await adminSetMembership(id, { status: "revoked", current_period_end: st.membership?.current_period_end ?? null });
      say(`${st.full_name}: acceso revocado.`);
    }
    await reloadAll();
  } catch (err) {
    say(err.message || "No se pudo guardar.", true);
  } finally {
    btn.disabled = false;
  }
});

// Recordar qué listas de sesiones están abiertas (la tabla se redibuja al guardar)
tableWrap.addEventListener("toggle", (e) => {
  const d = e.target.closest?.("[data-sessions-of]");
  if (!d) return;
  if (d.open) openSessions.add(d.dataset.sessionsOf);
  else openSessions.delete(d.dataset.sessionsOf);
}, true);

tableWrap.addEventListener("submit", async (e) => {
  const dateForm = e.target.closest("[data-session-date-form]");
  if (dateForm) {
    e.preventDefault();
    const sessionId = dateForm.closest("[data-session-id]")?.dataset.sessionId;
    const value = dateForm.querySelector("input").value; // aaaa-mm-dd o vacío
    const btn = dateForm.querySelector("button");
    btn.disabled = true;
    try {
      await adminSetSessionDate(sessionId, value || null);
      say(value ? `Fecha guardada: ${fmtDateOnly(value)}.` : "Fecha borrada: vuelve a usar la de Notion.");
      await reloadAll();
    } catch (err) {
      say(err.message, true);
    } finally {
      btn.disabled = false;
    }
    return;
  }

  const pinForm = e.target.closest("[data-pin-form]");
  if (pinForm) {
    e.preventDefault();
    const id = pinForm.closest("tr")?.dataset.id;
    const st = students.find((s) => s.id === id);
    const input = pinForm.querySelector("input");
    try {
      await adminSetStudentPin(id, input.value.trim());
      input.value = "";
      say(`PIN guardado para ${st?.full_name || "el alumno"}. Pasáselo en persona: no se puede volver a ver.`);
      await reloadAll();
    } catch (err) {
      say(err.message, true);
    }
    return;
  }

  const form = e.target.closest("[data-email-form]");
  if (!form) return;
  e.preventDefault();
  const id = form.closest("tr")?.dataset.id;
  const email = form.querySelector("input").value.trim().toLowerCase();
  if (email && !EMAIL_RE.test(email)) { say("Email inválido.", true); return; }
  try {
    await adminUpdateStudent(id, { email: email || null });
    say("Email guardado. Ahora podés asignarle un PIN.");
    await reloadAll();
  } catch (err) {
    say(err.code === "23505" ? "Ese email ya está asignado a otro alumno." : (err.message || "No se pudo guardar."), true);
  }
});

syncBtn.addEventListener("click", async () => {
  syncBtn.disabled = true;
  syncStatus.textContent = "Sincronizando con Notion… (puede tardar un minuto)";
  try {
    const res = await adminRunSync();
    say(`Sync OK: ${res.stats.students} alumnos, ${res.stats.sessions_updated} sesiones actualizadas.`);
    await reloadAll();
  } catch (err) {
    const known = {
      missing_notion_token: "Falta cargar NOTION_TOKEN en los secretos de Supabase.",
      already_running: "Ya hay una sincronización en curso.",
      unauthorized: "Tu sesión no tiene permisos de admin.",
    };
    say(known[err.message] || "La sincronización falló. Mirá el detalle arriba.", true);
  } finally {
    syncBtn.disabled = false;
    loadSync().catch(() => {});
  }
});

myPinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = myPinForm.querySelector("input");
  try {
    await adminSetMyPin(input.value.trim());
    input.value = "";
    say("Tu PIN de admin quedó guardado. Con él, el popup de /clinicas te trae directo acá.");
    await loadPins();
  } catch (err) {
    say(err.message, true);
  }
});

// ───────────────────────── Shop ─────────────────────────
const shopEl = $("[data-admin-shop]");
const productsEl = $("[data-products]");
const ordersEl = $("[data-orders]");
const linkForm = $("[data-link-form]");
const linkResult = $("[data-link-result]");
const usd = (n) => `USD ${Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 })}`;
const ars = (n) => `$${Math.round(Number(n)).toLocaleString("es-AR")}`;
const STATUS = {
  pending: ["Pendiente", "warn"], paid: ["Pagado", "on"], rejected: ["Rechazado", "off"],
  cancelled: ["Cancelado", "off"], expired: ["Vencido", "off"], refunded: ["Devuelto", "off"],
};
let products = [];
let orders = [];
const METHOD_LABEL = { mercadopago: "MercadoPago", transferencia: "Transferencia", efectivo: "Efectivo", otro: "Otro medio" };
// Link directo a cada producto (para landings): abre el shop con el checkout listo
const SHOP_LINK = "https://manupavez.com/shop.html?comprar=";
const CATEGORY_LABEL = { mentorias: "Mentorías", clinicas: "Clínicas", mixmaster: "Mix & Master", musica: "Música", otros: "Otros" };

// Fila simple: nombre + ojo (visible en el shop) + lápiz (editar). El resto vive en el editor.
function renderProduct(p) {
  const visible = Boolean(p.active && p.price_usd);
  return `
    <li class="admin-product${visible ? "" : " is-hidden"}" data-product-id="${esc(p.id)}">
      <div class="admin-product__info">
        <strong>${esc(p.name)}</strong>
        <small>${esc(CATEGORY_LABEL[p.category] || "Otros")} · ${p.price_usd ? `${usd(p.price_usd)} por ${esc(p.unit)}` : "sin precio"}${p.volume_min_qty ? ` · ${usd(p.volume_price_usd)} desde ${p.volume_min_qty}` : ""}${p.kind === "plan" ? " · activa el acceso al Lab" : ""}${p.seats_total ? ` · ${p.seats_taken}/${p.seats_total} alumnos${p.seats_taken >= p.seats_total ? " (CUPOS COMPLETOS)" : ""}` : ""}</small>
      </div>
      <button type="button" class="admin-icon${visible ? " is-on" : ""}" data-toggle-visible
        aria-pressed="${visible}" ${p.price_usd ? "" : "disabled"}
        title="${p.price_usd ? (visible ? "Visible en el shop · tocá para ocultarlo" : "Oculto · tocá para mostrarlo en el shop") : "Ponele precio para poder mostrarlo"}"
        aria-label="${visible ? "Ocultar" : "Mostrar"} ${esc(p.name)} en el shop">
        <svg viewBox="0 0 24 24" aria-hidden="true">${visible
          ? '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'
          : '<path d="M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'}</svg>
        <span>${visible ? "VISIBLE" : "OCULTO"}</span>
      </button>
      <button type="button" class="admin-icon" data-edit-product title="Editar" aria-label="Editar ${esc(p.name)}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="M14 6l4 4"/></svg>
      </button>
    </li>`;
}

// Método de cobro de un vistazo: link de MercadoPago / transferencia / efectivo…
function renderMethod(o) {
  const m = o.payment_method || "mercadopago";
  const text = m === "mercadopago" ? (o.source === "admin_link" ? "Link de MercadoPago" : "MercadoPago") : (METHOD_LABEL[m] || m);
  return `<span class="admin-method admin-method--${esc(m)}">${esc(text)}</span>`;
}

function renderOrder(o) {
  const [label, cls] = STATUS[o.status] || [o.status, "off"];
  const when = new Date(o.created_at).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
  const canCopy = o.status === "pending" && o.init_point && new Date(o.expires_at) > new Date();
  return `
    <tr data-order-id="${esc(o.id)}">
      <td>${esc(when)}</td>
      <td>${esc(o.buyer_name)}<small>${esc(o.buyer_email)}</small></td>
      <td>${esc(o.product_name)}${o.source === "admin_link" ? "<small>Precio especial</small>" : ""}${o.note ? `<small>${esc(o.note)}</small>` : ""}</td>
      <td>${usd(o.price_usd)}<small>${ars(o.amount_ars)} · MEP ${esc(Number(o.fx_mep).toLocaleString("es-AR"))}</small></td>
      <td>${renderMethod(o)}</td>
      <td><span class="admin-pill admin-pill--${cls}">${esc(label)}</span>${o.status === "paid" && o.manual_note ? `<small>${esc(o.manual_note)}</small>` : o.status === "pending" && o.payment_method === "transferencia" ? `<small>Código ${esc(o.id.slice(0, 8).toUpperCase())}</small>` : ""}</td>
      <td class="admin-actions">
        ${canCopy ? `<button type="button" class="mp-btn ghost small" data-copy="${esc(o.init_point)}">COPIAR LINK</button>` : ""}
        ${o.status === "pending" || o.status === "expired" ? `<button type="button" class="mp-btn ok small" data-markpaid-open="${esc(o.id)}">MARCAR COMO PAGADO</button>` : ""}
        ${o.status === "pending" ? `<button type="button" class="mp-btn danger small" data-cancel-order="${esc(o.id)}">CANCELAR</button>` : ""}
        ${o.status === "paid" && o.kind === "plan" && !o.fulfilled_at ? `
          <small>Pagó con un mail que no es de ningún alumno:</small>
          <select data-assign-student aria-label="Alumno para este pago"><option value="">Elegí el alumno…</option>${students.map((s) => `<option value="${esc(s.id)}">${esc(s.full_name)}</option>`).join("")}</select>
          <button type="button" class="mp-btn ok small" data-assign-order="${esc(o.id)}">ASIGNAR Y ACTIVAR 30 DÍAS</button>` : ""}
      </td>
    </tr>`;
}

async function loadShop() {
  const [prods, ords] = await Promise.all([adminListProducts(), adminListOrders()]);
  products = prods;
  orders = ords;
  closeProductEditor();
  const services = prods.filter((p) => p.category !== "musica"); // los temas se editan en la sección Música
  productsEl.innerHTML = services.length ? services.map(renderProduct).join("") : `<li class="admin-product">Todavía no hay productos.</li>`;
  ordersEl.innerHTML = orders.length
    ? orders.map(renderOrder).join("")
    : `<tr><td colspan="7">Todavía no hay pedidos.</td></tr>`;

  const prodSel = linkForm.elements.namedItem("product");
  // También los ocultos del shop (ej. Resonancia): se venden con link de admin
  prodSel.innerHTML = prods.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.price_usd ? ` — ${usd(p.price_usd)} por ${esc(p.unit)}` : ""}${p.active ? "" : " (no visible en el shop)"}</option>`).join("");
  const stSel = linkForm.elements.namedItem("student");
  stSel.innerHTML = `<option value="">Otra persona (no es alumno)</option>` +
    students.filter((s) => s.email).map((s) => `<option value="${esc(s.id)}">${esc(s.full_name)}</option>`).join("");
  syncLinkForm();
}

// El precio sugerido es el de lista × cantidad; vos lo cambiás al especial
function syncLinkForm() {
  const p = products.find((x) => x.id === linkForm.elements.namedItem("product").value);
  const qty = linkForm.elements.namedItem("quantity");
  qty.max = p?.max_qty || 1;
  if (Number(qty.value) > Number(qty.max)) qty.value = qty.max;
  const n = Number(qty.value || 1);
  const unit = p?.volume_min_qty && n >= p.volume_min_qty ? p.volume_price_usd : p?.price_usd;
  if (unit) linkForm.elements.namedItem("price").value = (unit * n).toFixed(2);
  const isStudent = Boolean(linkForm.elements.namedItem("student").value);
  linkForm.querySelectorAll("[data-other]").forEach((el) => { el.hidden = isStudent; });
}
linkForm.addEventListener("change", (e) => {
  if (["product", "quantity", "student"].includes(e.target.name)) syncLinkForm();
  // Cambiar el método no toca el precio (puede ser un precio especial ya escrito)
  if (e.target.name === "method") {
    $("[data-link-submit]").textContent = e.target.value === "transferencia" ? "GENERAR PEDIDO" : "GENERAR LINK";
    linkResult.hidden = true;
  }
});

linkForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = linkForm.elements;
  const btn = linkForm.querySelector('button[type="submit"]');
  btn.disabled = true;
  linkResult.hidden = true;
  try {
    const out = await adminCreatePaymentLink({
      product_id: f.namedItem("product").value,
      student_id: f.namedItem("student").value || null,
      name: f.namedItem("name").value.trim(),
      email: f.namedItem("email").value.trim(),
      quantity: Number(f.namedItem("quantity").value || 1),
      price_usd: Number(f.namedItem("price").value),
      note: f.namedItem("note").value.trim(),
      method: f.namedItem("method").value,
    });
    if (out.method === "transferencia") {
      // Sin MercadoPago: queda un pedido pendiente y el mensaje listo para mandar.
      // Alias y titular vienen del servidor (secretos TRANSFER_*), no del HTML.
      const firstName = String(out.buyer_name || "").split(/\s+/)[0] || "";
      const message = [
        `Hola ${firstName}! Te paso los datos para el pago de ${out.concept}:`,
        `Monto: ${ars(out.amount_ars)} ARS (USD ${Number(out.price_usd).toLocaleString("es-AR", { maximumFractionDigits: 2 })} a dólar MEP del día)`,
        `Alias: ${out.transfer?.alias || ""}`,
        `Titular: ${out.transfer?.holder || ""}`,
        "Cuando hagas la transferencia avisame y lo dejo registrado.",
      ].join("\n");
      linkResult.innerHTML = `
        <p>Pedido por transferencia creado: <strong>${usd(out.price_usd)}</strong> → <strong>${ars(out.amount_ars)}</strong> (MEP ${esc(out.fx_mep)}). Quedó <strong>pendiente</strong> en Pedidos: cuando te transfiera, tocá <strong>MARCAR COMO PAGADO</strong>.</p>
        <textarea class="admin-linkresult__msg" readonly rows="6" aria-label="Mensaje para el alumno">${esc(message)}</textarea>
        <div class="admin-linkresult__row">
          <button type="button" class="mp-btn primary small" data-copy="${esc(message)}">COPIAR MENSAJE</button>
        </div>`;
      linkResult.hidden = false;
      await loadShop();
      return;
    }
    linkResult.innerHTML = `
      <p>Link listo: <strong>${usd(out.price_usd)}</strong> → <strong>${ars(out.amount_ars)}</strong> (MEP ${esc(out.fx_mep)}). Vence en 7 días.</p>
      <div class="admin-linkresult__row">
        <input type="text" readonly value="${esc(out.init_point)}" aria-label="Link de pago" />
        <button type="button" class="mp-btn primary small" data-copy="${esc(out.init_point)}">COPIAR</button>
      </div>`;
    linkResult.hidden = false;
    await loadShop();
  } catch (err) {
    say(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

// Alta / edición de productos: el lápiz abre el editor debajo de la fila; "+ NUEVO", al final de la lista
const productForm = $("[data-product-form]");
const productEditor = $("[data-product-editor]");
const productEditorHome = $("[data-product-editor-home]");
const productCopyBtn = $("[data-product-copy]");
function closeProductEditor() {
  productForm.reset();
  productForm.elements.namedItem("id").value = "";
  productEditor.hidden = true;
  productEditorHome.append(productEditor);
  productsEl.querySelectorAll(".is-editing").forEach((el) => el.classList.remove("is-editing"));
}
function openProductEditor(p, row) {
  closeProductEditor();
  const f = productForm.elements;
  if (p) {
    f.namedItem("id").value = p.id;
    f.namedItem("name").value = p.name;
    f.namedItem("price").value = p.price_usd ?? "";
    f.namedItem("unit").value = p.unit;
    f.namedItem("category").value = p.category || "otros";
    f.namedItem("max_qty").value = p.max_qty;
    f.namedItem("description").value = p.description || "";
    f.namedItem("active").checked = p.active;
    f.namedItem("features").value = (p.features || []).map((x) => `${x.highlight ? "* " : ""}${x.text}`).join("\n");
    f.namedItem("fine_print").value = p.fine_print || "";
    f.namedItem("volume_min_qty").value = p.volume_min_qty ?? "";
    f.namedItem("volume_price").value = p.volume_price_usd ?? "";
    f.namedItem("seats_total").value = p.seats_total ?? "";
    f.namedItem("seats_taken").value = p.seats_taken ?? 0;
  }
  $("[data-product-form-title]").textContent = p ? `Editar: ${p.name}` : "Nuevo producto";
  $("[data-product-submit]").textContent = p ? "GUARDAR CAMBIOS" : "CREAR PRODUCTO";
  const canLink = Boolean(p?.active && p?.price_usd);
  productCopyBtn.hidden = !canLink;
  if (canLink) productCopyBtn.dataset.copy = SHOP_LINK + encodeURIComponent(p.slug);
  if (row) { row.classList.add("is-editing"); row.after(productEditor); }
  productEditor.hidden = false;
  productEditor.scrollIntoView({ behavior: "smooth", block: "nearest" });
  f.namedItem("name").focus({ preventScroll: true });
}
productsEl.addEventListener("click", async (e) => {
  const row = e.target.closest("[data-product-id]");
  const p = row && products.find((x) => x.id === row.dataset.productId);
  if (!p) return;

  if (e.target.closest("[data-edit-product]")) {
    if (row.classList.contains("is-editing")) closeProductEditor();
    else openProductEditor(p, row);
    return;
  }

  const eye = e.target.closest("[data-toggle-visible]");
  if (!eye) return;
  const next = !(p.active && p.price_usd);
  eye.disabled = true;
  try {
    await adminUpdateProduct(p.id, { price_usd: p.price_usd, active: next });
    say(`${p.name}: ${next ? "visible" : "oculto"} en el shop.`);
    await loadShop();
  } catch (err) {
    eye.disabled = false;
    say(err.message, true);
  }
});
$("[data-product-new]").addEventListener("click", () => openProductEditor(null, null));
$("[data-product-cancel]").addEventListener("click", closeProductEditor);
productForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = productForm.elements;
  const name = f.namedItem("name").value.trim();
  const price = Number(f.namedItem("price").value);
  const maxQty = Math.round(Number(f.namedItem("max_qty").value) || 1);
  if (name.length < 2) { say("Poné un nombre.", true); return; }
  if (!Number.isFinite(price) || price <= 0) { say("Precio inválido.", true); return; }
  if (maxQty < 1 || maxQty > 20) { say("El máximo por compra va de 1 a 20.", true); return; }
  const volMin = f.namedItem("volume_min_qty").value ? Math.round(Number(f.namedItem("volume_min_qty").value)) : null;
  const volPrice = f.namedItem("volume_price").value ? Number(f.namedItem("volume_price").value) : null;
  if ((volMin === null) !== (volPrice === null)) { say("Para el descuento por cantidad completá los dos campos (o dejá los dos vacíos).", true); return; }
  if (volMin !== null && (volMin < 2 || volMin > 20 || !(volPrice > 0) || volPrice >= price)) { say("Descuento inválido: desde 2 a 20 unidades y un precio menor al normal.", true); return; }
  if (volMin !== null && volMin > maxQty) { say("El descuento empieza en más unidades que el máximo por compra: subí el máximo.", true); return; }
  const seatsTotal = f.namedItem("seats_total").value ? Math.round(Number(f.namedItem("seats_total").value)) : null;
  const seatsTaken = Math.round(Number(f.namedItem("seats_taken").value) || 0);
  if (seatsTotal !== null && (seatsTotal < 1 || seatsTotal > 100)) { say("Los cupos totales van de 1 a 100 (o vacío para no poner límite).", true); return; }
  if (seatsTaken < 0 || seatsTaken > (seatsTotal ?? 100)) { say("Los cupos ocupados no pueden superar el total.", true); return; }
  const features = f.namedItem("features").value.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 12)
    .map((l) => (l.startsWith("*") ? { text: l.replace(/^\*\s*/, "").slice(0, 200), highlight: true } : { text: l.slice(0, 200), highlight: false }));
  const btn = $("[data-product-submit]");
  btn.disabled = true;
  try {
    const editing = Boolean(f.namedItem("id").value);
    await adminSaveProduct({
      id: f.namedItem("id").value || null,
      name,
      description: f.namedItem("description").value.trim(),
      category: f.namedItem("category").value,
      price_usd: Math.round(price * 100) / 100,
      unit: f.namedItem("unit").value,
      max_qty: maxQty,
      active: f.namedItem("active").checked,
      features,
      fine_print: f.namedItem("fine_print").value.trim(),
      volume_min_qty: volMin,
      volume_price_usd: volPrice === null ? null : Math.round(volPrice * 100) / 100,
      seats_total: seatsTotal,
      seats_taken: seatsTaken,
    });
    say(`${name}: ${editing ? "cambios guardados" : "producto creado"}.`);
    await loadShop();
  } catch (err) {
    say(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

// ── Marcar como pagado (transferencia / efectivo) ──
const markEl = $("[data-markpaid]");
const markForm = $("[data-markpaid-form]");
const markResult = $("[data-markpaid-result]");
const markSubmit = $("[data-markpaid-submit]");
let markingOrder = null;

const MARK_MESSAGES = {
  student_required: "Elegí el alumno para activarle el acceso.",
  already_paid: "Esta orden ya estaba pagada.",
  student_not_found: "No encontré ese alumno. Recargá la página.",
  not_found: "No encontré esa orden. Recargá la página.",
  invalid_method: "Elegí el medio de pago.",
  unauthorized: "Tu sesión no tiene permisos de admin. Volvé a entrar con tu PIN.",
  no_session: "Tu sesión se cerró. Volvé a entrar con tu PIN.",
  network: "Sin conexión. Revisá tu internet y probá de nuevo.",
};

function openMarkPaid(order) {
  markingOrder = order;
  const isPlan = order.kind === "plan";
  $("[data-markpaid-summary]").innerHTML =
    `<strong>${esc(order.product_name)}</strong> · ${esc(order.buyer_name)} (${esc(order.buyer_email)})<br>` +
    `Monto del pedido: <strong>${usd(order.price_usd)}</strong> = <strong>${ars(order.amount_ars)}</strong> (MEP ${esc(Number(order.fx_mep).toLocaleString("es-AR"))}). Comparalo con lo que te entró.`;
  $("[data-markpaid-required]").textContent = isPlan ? "(obligatorio: le activa 30 días)" : "(opcional)";
  const sel = markForm.elements.namedItem("student");
  sel.innerHTML = `<option value="">${isPlan ? "Elegí el alumno…" : "Ninguno (no es alumno)"}</option>` +
    students.map((s) => `<option value="${esc(s.id)}"${s.id === order.student_id ? " selected" : ""}>${esc(s.full_name)}</option>`).join("");
  markForm.elements.namedItem("method").value = "transferencia";
  markForm.elements.namedItem("note").value = "";
  markResult.textContent = "";
  markResult.className = "admin-markpaid__result";
  markForm.hidden = false;
  markEl.hidden = false;
  markEl.scrollIntoView({ behavior: "smooth", block: "center" });
  markEl.focus({ preventScroll: true });
}

function closeMarkPaid() {
  markingOrder = null;
  markEl.hidden = true;
}

ordersEl.addEventListener("click", async (e) => {
  const assignBtn = e.target.closest("[data-assign-order]");
  if (assignBtn) {
    const order = orders.find((o) => o.id === assignBtn.dataset.assignOrder);
    const studentId = assignBtn.closest("td")?.querySelector("[data-assign-student]")?.value;
    if (!order) return;
    if (!studentId) { say("Elegí el alumno para este pago.", true); return; }
    const st = students.find((s) => s.id === studentId);
    if (!confirm(`¿Asignar el pago de ${order.buyer_name} (${order.product_name}) a ${st?.full_name}?\n\nLe activa 30 días y le llega el mail de mes confirmado.`)) return;
    assignBtn.disabled = true;
    try {
      const out = await adminAssignPlanOrder(order.id, studentId);
      if (out?.result === "activated") {
        say(`${st?.full_name}: acceso activo hasta el ${new Date(out.until).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" })}. Le llega el mail en unos minutos.`);
        await reloadAll().then(() => loadShop()).catch(() => {});
      } else {
        say(out?.result === "already_fulfilled" ? "Ese pago ya estaba asignado." : "No se pudo asignar. Recargá la página.", true);
        assignBtn.disabled = false;
      }
    } catch (err) {
      say(err.message || "No se pudo asignar.", true);
      assignBtn.disabled = false;
    }
    return;
  }
  const cancelBtn = e.target.closest("[data-cancel-order]");
  if (cancelBtn) {
    const order = orders.find((o) => o.id === cancelBtn.dataset.cancelOrder);
    if (!order) return;
    if (!confirm(`¿Cancelar el pedido de ${order.buyer_name} (${order.product_name}, ${ars(order.amount_ars)})?\n\nSe anula su link de pago y ya no se puede marcar como pagado.`)) return;
    cancelBtn.disabled = true;
    const out = await adminCancelOrder(order.id);
    if (out.result === "cancelled") {
      order.status = "cancelled";
      ordersEl.innerHTML = orders.map(renderOrder).join("");
      say(out.mp_link_still_active
        ? `Pedido de ${order.buyer_name} cancelado, pero no se pudo anular el link de MercadoPago: anulalo desde tu cuenta de MercadoPago.`
        : `Pedido de ${order.buyer_name} cancelado.`, Boolean(out.mp_link_still_active));
      return;
    }
    cancelBtn.disabled = false;
    say(out.result === "already_paid"
      ? "Ese pedido ya está pagado: no se puede cancelar. Si hay que devolver la plata, hacelo desde MercadoPago."
      : out.result === "invalid_status"
        ? `Ese pedido ya no está pendiente (está ${STATUS[out.status]?.[0]?.toLowerCase() || out.status}).`
        : MARK_MESSAGES[out.result] || "No se pudo cancelar. Probá de nuevo.", true);
    return;
  }
  const btn = e.target.closest("[data-markpaid-open]");
  if (!btn) return;
  const order = orders.find((o) => o.id === btn.dataset.markpaidOpen);
  if (order) openMarkPaid(order);
});
$("[data-markpaid-cancel]").addEventListener("click", closeMarkPaid);

markForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!markingOrder) return;
  const f = markForm.elements;
  const studentId = f.namedItem("student").value || null;
  const show = (text, tone) => {
    markResult.textContent = text;
    markResult.className = `admin-markpaid__result is-${tone}`;
  };
  if (markingOrder.kind === "plan" && !studentId) { show(MARK_MESSAGES.student_required, "error"); f.namedItem("student").focus(); return; }

  markSubmit.disabled = true;
  show("Guardando…", "info");
  const out = await adminMarkOrderPaid({
    order_id: markingOrder.id,
    student_id: studentId,
    method: f.namedItem("method").value,
    note: f.namedItem("note").value.trim(),
  });
  markSubmit.disabled = false;

  if (out.result === "paid") {
    let text = out.plan === "activated"
      ? `Pagado. Acceso activo hasta el ${new Date(out.until).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" })}.`
      : "Pagado.";
    if (out.mp_link_still_active) text += " No se pudo anular el link de MercadoPago: anulalo desde tu cuenta de MercadoPago.";
    show(text, out.mp_link_still_active ? "warn" : "ok");
    // La fila cambia al instante; la recarga completa (alumnos + pedidos) tarda unos segundos
    Object.assign(markingOrder, {
      status: "paid",
      payment_method: f.namedItem("method").value,
      manual_note: f.namedItem("note").value.trim() || null,
    });
    ordersEl.innerHTML = orders.map(renderOrder).join("");
    markForm.hidden = true;
    markingOrder = null;
    await reloadAll().then(() => loadShop()).catch(() => {});
    return;
  }
  const text = out.result === "invalid_status"
    ? `Esta orden no se puede marcar como pagada (está ${STATUS[out.status]?.[0]?.toLowerCase() || out.status}).`
    : MARK_MESSAGES[out.result] || "No se pudo marcar como pagado. Probá de nuevo.";
  show(text, "error");
});

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-copy]");
  if (!btn) return;
  try {
    await navigator.clipboard.writeText(btn.dataset.copy);
    const prev = btn.textContent;
    btn.textContent = "¡COPIADO!";
    setTimeout(() => { btn.textContent = prev; }, 1500);
  } catch {
    say("No pude copiar: seleccioná el link y copialo a mano.", true);
  }
});

msg.addEventListener("click", () => { if (msg.classList.contains("is-toast")) say(""); });

// ── Resumen: todo de un vistazo (admin_overview) + accesos directos ──
const SB_EDITOR = "https://supabase.com/dashboard/project/psnprhzowknhfylvgcci/editor";
const QUICK_LINKS = [
  ["ventas.html", "Panel de ventas", "Entradas, RRPP, invitados, códigos de puerta y PIN del socio"],
  ["puerta.html", "Puerta", "Para seguridad: buscan nombres y marcan INGRESÓ (código de 4 números)"],
  ["#alumnos", "Alumnos del Lab", "Acceso, PIN y seguimiento"],
  ["#pedidos", "Pedidos del shop", "Marcar transferencias como pagadas"],
  ["#link-especial", "Link de pago especial", "Precio a medida para un alumno"],
  ["#consultas", "Consultas del Lab", "Quién aplicó y si ya le salió el mail de seguimiento"],
  ["#booking", "Pedidos de fecha", "Quién quiere contratarte y en qué quedó cada pedido"],
  ["#visitas", "Visitas", "Cuánta gente entra, de dónde llega y qué toca"],
  ["#fechas", "Fechas ocupadas", "Marcar o liberar días del calendario de booking"],
  ["#fans", "Fans", "La lista de suscriptos, con buscador y descarga"],
  [SB_EDITOR, "Base de datos", "La pantalla técnica de Supabase, para casos raros"],
];

const dayLabel = (d) => new Date(`${d}T12:00:00-03:00`).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short" });
const money = (n) => `$${Math.round(Number(n) || 0).toLocaleString("es-AR")}`;

function ovCard(title, big, lines, links) {
  return `<article class="ov-card">
    <h3>${esc(title)}</h3>
    <p class="ov-big">${esc(big)}</p>
    ${lines.map((l) => `<p class="ov-line">${esc(l)}</p>`).join("")}
    <p class="ov-actions">${links.map(([href, label]) => `<a class="mp-btn ghost small" href="${esc(href)}"${/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : ""}>${esc(label)}</a>`).join("")}</p>
  </article>`;
}

async function loadOverview() {
  const box = $("[data-overview]");
  $("[data-ov-links]").innerHTML = QUICK_LINKS.map(([href, label, help]) =>
    `<li><a href="${esc(href)}"${/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : ""}><strong>${esc(label)}</strong><span>${esc(help)}</span></a></li>`).join("");
  box.hidden = false;

  const [{ data: o, error }, traffic] = await Promise.all([
    supabase.rpc("admin_overview"),
    fetchTraffic(7).catch(() => null), // sin visitas, el resto del resumen se ve igual
  ]);
  if (error || !o) { $("[data-ov-cards]").innerHTML = `<p class="admin-note">No se pudo cargar el resumen.</p>`; return; }
  setNavCount("pedidos", o.shop_pending ?? 0);

  const cards = (o.events || []).map((ev) => {
    const used = (ev.tickets || 0) + (ev.guests || 0);
    return ovCard(
      `${ev.name}${ev.date ? ` · ${dayLabel(ev.date)}` : ""}`,
      money(ev.revenue),
      [`${ev.tickets} entradas vendidas · ${ev.guests} invitados`, ev.capacity ? `${used} de ${ev.capacity} lugares` : "", ev.venue || ""].filter(Boolean),
      [[`ventas.html?evento=${encodeURIComponent(ev.slug)}`, "VENTAS"], ["puerta.html", "PUERTA"], [`${ev.slug}.html`, "PÁGINA DE VENTA"]],
    );
  });
  if (traffic) cards.push(ovCard("Visitas a la web", num(traffic.visits), ["en los últimos 7 días", trendText(traffic)], [["#visitas", "VER VISITAS"]]));
  cards.push(ovCard("Consultas del Lab", String(o.leads_30d ?? 0),
    ["en los últimos 30 días", o.followups_pending ? `${o.followups_pending} sin seguimiento todavía` : "Seguimientos al día"],
    [["#consultas", "VER CONSULTAS"], ["#alumnos", "ALUMNOS"]]));
  cards.push(ovCard("Fans", String(o.fans ?? 0),
    [o.fans_7d ? `+${o.fans_7d} esta semana` : "Sin altas esta semana"],
    [["#fans", "VER LISTA"]]));
  cards.push(ovCard("Booking", `${o.busy_days_90 ?? 0} días ocupados`,
    ["próximos 90 días", (o.next_busy || []).length ? `Próximos: ${(o.next_busy || []).slice(0, 3).map(dayLabel).join(", ")}` : "Sin fechas ocupadas cargadas"],
    [["#booking", "VER PEDIDOS"], ["#fechas", "CARGAR FECHAS"], ["booking.html", "VER CALENDARIO"]]));
  cards.push(ovCard("Shop", `${o.shop_pending ?? 0} pendientes`,
    [`${o.shop_paid_30d ?? 0} pagados en los últimos 30 días`],
    [["#pedidos", "VER PEDIDOS"]]));
  $("[data-ov-cards]").innerHTML = cards.join("");
}

// ── Números de la home (site_stats + YouTube automático) ──
const statsForm = $("[data-stats-form]");
const STAT_FIELDS = ["start_year", "instagram_followers", "soundcloud_followers", "spotify_followers", "other_plays", "yearly_listeners", "intl_labels"];
let statsAuto = null;
const num = (n) => (n == null ? "—" : Math.round(n).toLocaleString("es-AR"));

function readStatsForm() {
  const row = {};
  for (const f of STAT_FIELDS) row[f] = Math.max(0, Math.round(Number(statsForm.elements[f].value) || 0));
  return row;
}

function renderStatsPreview() {
  if (!statsAuto) return;
  const row = readStatsForm();
  const s = computeStats(row, statsAuto);
  const a = statsAuto;
  const auto = (v, label) => (v ? `${num(v)} de ${label}` : `${label}: todavía sin dato (se muestra el número anterior)`);
  $("[data-stats-preview]").innerHTML = `
    <p><strong>Así se ve en la home:</strong></p>
    <p>${num(s.years)}+ años en cabina</p>
    <p>${num(s.followers)}+ seguidores <span class="admin-note">= Instagram + SoundCloud + Spotify + ${esc(auto(a.youtubeSubscribers, "YouTube"))}</span></p>
    <p>${num(s.plays)}+ reproducciones <span class="admin-note">= Spotify y otras + ${esc(auto(a.youtubeViews, "vistas de YouTube"))}</span></p>
    <p>${num(s.listeners)}+ oyentes anuales · ${num(s.labels)}+ sellos internacionales</p>`;
}

async function loadStats() {
  const box = $("[data-stats]");
  const { row, auto } = await loadStatsSources(supabase);
  statsAuto = auto;
  if (!row) { box.hidden = false; $("[data-stats-preview]").textContent = "No pude leer los números (tabla site_stats)."; return; }
  for (const f of STAT_FIELDS) statsForm.elements[f].value = row[f] ?? 0;
  box.hidden = false;
  renderStatsPreview();
}

statsForm?.addEventListener("input", renderStatsPreview);
statsForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = statsForm.querySelector('button[type="submit"]');
  btn.disabled = true;
  const { error } = await supabase.from("site_stats")
    .update({ ...readStatsForm(), updated_at: new Date().toISOString() }).eq("id", 1);
  btn.disabled = false;
  if (error) { say(`No se pudo guardar: ${error.message}`, true); return; }
  say("Números guardados. Ya se ven en la home.");
  renderStatsPreview();
});

// ── Consultas del Lab (lab_leads, solo lectura) ──
const leadsRowsEl = $("[data-leads-rows]");
const leadsSearch = $("[data-leads-search]");
let leads = [];
const SOURCE_LABEL = { aplicar: "Aplicar al Lab", clinicas: "Clínicas", tickets: "Entradas", waitlist: "Lista de espera", web: "Web", beat: "Frequency Beat" };
// Las consultas guardan "page:aplicar · source:instagram": mostramos la página (y de dónde vino)
const srcLabel = (s) => {
  if (!s) return "—";
  const page = /page:([\w-]+)/.exec(s)?.[1];
  const from = /source:([\w-]+)/.exec(s)?.[1];
  const plan = /plan:([^·]+)/.exec(s)?.[1]?.trim();
  if (page) return `${SOURCE_LABEL[page] || page}${from ? ` (${from})` : ""}${plan ? ` · ${plan}` : ""}`;
  return SOURCE_LABEL[s] || s;
};
const matches = (q, ...fields) => !q || fields.some((f) => String(f ?? "").toLowerCase().includes(q));

function followupCell(l) {
  if (l.followup_sent_at) return `Mail enviado<small>${esc(fmt(l.followup_sent_at))}</small>`;
  if (l.followup_error) return `<span class="admin-tag is-warn">No salió</span><small>${esc(l.followup_error)}</small>`;
  const d = daysSince(l.created_at);
  if (d != null && d >= 7) return `<span class="admin-tag">Sin mail</span><small>Pasó la ventana de 7 días</small>`;
  if (d != null && d >= 3) return `<span class="admin-tag is-on">Sale hoy o mañana</span>`;
  return `<span class="admin-tag is-on">Pendiente</span><small>Sale a los 3 días si no compra</small>`;
}

function renderLeads() {
  const q = (leadsSearch?.value || "").trim().toLowerCase();
  const list = leads.filter((l) => matches(q, l.name, l.email, l.message, l.goal, l.level));
  $("[data-leads-count]").textContent = q ? `${list.length} de ${leads.length}` : `${leads.length} consultas`;
  leadsRowsEl.innerHTML = list.length ? list.map((l) => `<tr>
      <th scope="row">${esc(l.name || "Sin nombre")}<small><a href="mailto:${esc(l.email)}">${esc(l.email)}</a></small></th>
      <td>${esc(l.level || "—")}<small>${esc(l.goal || "")}</small></td>
      <td class="admin-cell-msg">${esc(l.message || "—")}</td>
      <td>${esc(fmt(l.created_at))}<small>${esc(agoLabel(daysSince(l.created_at)))} · ${esc(srcLabel(l.source))}</small></td>
      <td>${followupCell(l)}</td>
    </tr>`).join("")
    : `<tr><td colspan="5" class="admin-empty">${q ? "Ninguna consulta coincide con la búsqueda." : "Todavía no llegó ninguna consulta."}</td></tr>`;
}

async function loadLeads() {
  const { data, error } = await supabase.from("lab_leads")
    .select("id,name,email,level,goal,message,source,created_at,followup_sent_at,followup_error")
    .order("created_at", { ascending: false }).limit(300);
  $("[data-leads]").hidden = false;
  if (error) { leadsRowsEl.innerHTML = `<tr><td colspan="5" class="admin-empty">No se pudieron cargar las consultas.</td></tr>`; return; }
  leads = data || [];
  setNavCount("consultas", leads.filter((l) => (daysSince(l.created_at) ?? 99) <= 7).length, "nuevas esta semana");
  renderLeads();
}
leadsSearch?.addEventListener("input", renderLeads);

// ── Fechas ocupadas (booking_busy) ──
const busyForm = $("[data-busy-form]");
const busyRowsEl = $("[data-busy-rows]");
const todayISO = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
let busy = [];

function renderBusy() {
  busyRowsEl.innerHTML = busy.length ? busy.map((b) => `<tr>
      <th scope="row">${esc(dayLabel(b.day))}<small>${esc(fmtDateOnly(b.day))}</small></th>
      <td>${esc(b.note || "—")}</td>
      <td class="admin-cell-actions"><button type="button" class="mp-btn ghost small" data-busy-free="${esc(b.day)}">LIBERAR</button></td>
    </tr>`).join("")
    : `<tr><td colspan="3" class="admin-empty">No tenés fechas ocupadas cargadas. En la web todo aparece libre.</td></tr>`;
}

async function loadBusy() {
  const { data, error } = await supabase.from("booking_busy").select("day,note").gte("day", todayISO()).order("day");
  $("[data-busy]").hidden = false;
  if (error) { busyRowsEl.innerHTML = `<tr><td colspan="3" class="admin-empty">No se pudieron cargar las fechas.</td></tr>`; return; }
  busy = data || [];
  renderBusy();
}

if (busyForm) busyForm.elements.from.min = busyForm.elements.to.min = todayISO();
busyForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const from = busyForm.elements.from.value;
  const to = busyForm.elements.to.value || from;
  const note = busyForm.elements.note.value.trim() || null;
  if (!from) { say("Elegí al menos un día.", true); return; }
  if (to < from) { say("La fecha «hasta» tiene que ser igual o posterior a «desde».", true); return; }
  const days = [];
  for (let d = new Date(`${from}T12:00:00`); d <= new Date(`${to}T12:00:00`); d.setDate(d.getDate() + 1)) {
    days.push(d.toLocaleDateString("en-CA"));
    if (days.length > 120) { say("Máximo 120 días de una vez.", true); return; }
  }
  const btn = busyForm.querySelector('button[type="submit"]');
  btn.disabled = true;
  const { error } = await supabase.from("booking_busy").upsert(days.map((day) => ({ day, note })), { onConflict: "day" });
  btn.disabled = false;
  if (error) { say(`No se pudo guardar: ${error.message}`, true); return; }
  busyForm.reset();
  say(days.length === 1 ? "Día marcado como ocupado." : `${days.length} días marcados como ocupados.`);
  loadBusy();
});
busyRowsEl?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-busy-free]");
  if (!btn) return;
  btn.disabled = true;
  const { error } = await supabase.from("booking_busy").delete().eq("day", btn.dataset.busyFree);
  if (error) { btn.disabled = false; say(`No se pudo liberar: ${error.message}`, true); return; }
  say("Fecha liberada: ya aparece disponible en la web.");
  busy = busy.filter((b) => b.day !== btn.dataset.busyFree);
  renderBusy();
});

// ── Fans (solo lectura + descarga) ──
const fansRowsEl = $("[data-fans-rows]");
const fansSearch = $("[data-fans-search]");
const fansUnsub = $("[data-fans-unsub]");
let fans = [];

function renderFans() {
  const q = (fansSearch?.value || "").trim().toLowerCase();
  const active = fans.filter((f) => !f.unsubscribed_at);
  const base = fansUnsub?.checked ? fans : active;
  const list = base.filter((f) => matches(q, f.name, f.email, f.city, f.event_slug));
  const bajas = fans.length - active.length;
  $("[data-fans-count]").textContent = `${active.length} suscriptos${bajas ? ` · ${bajas} bajas` : ""}${q ? ` · ${list.length} coinciden` : ""}`;
  fansRowsEl.innerHTML = list.length ? list.map((f) => `<tr${f.unsubscribed_at ? ' class="is-off"' : ""}>
      <th scope="row">${esc(f.name || "Sin nombre")}<small><a href="mailto:${esc(f.email)}">${esc(f.email)}</a>${f.phone ? ` · ${esc(f.phone)}` : ""}</small></th>
      <td>${esc(f.city || "—")}</td>
      <td>${esc(srcLabel(f.source))}<small>${esc([f.event_slug, f.wants_music ? "fechas y música" : "solo fechas", f.lang === "en" ? "inglés" : ""].filter(Boolean).join(" · "))}</small></td>
      <td>${esc(fmt(f.created_at))}${f.unsubscribed_at ? `<small>Se dio de baja el ${esc(fmt(f.unsubscribed_at))}</small>` : ""}</td>
    </tr>`).join("")
    : `<tr><td colspan="4" class="admin-empty">${q ? "Ningún fan coincide con la búsqueda." : "Todavía no hay fans en la lista."}</td></tr>`;
}

async function loadFans() {
  const { data, error } = await supabase.from("fans")
    .select("email,name,phone,city,source,event_slug,created_at,unsubscribed_at,wants_music,lang")
    .order("created_at", { ascending: false }).limit(5000);
  $("[data-fans]").hidden = false;
  if (error) { fansRowsEl.innerHTML = `<tr><td colspan="4" class="admin-empty">No se pudo cargar la lista.</td></tr>`; return; }
  fans = data || [];
  renderFans();
  setFanMailList(fans);
}
initFanMail({ say, reload: loadFans });
fansSearch?.addEventListener("input", renderFans);
fansUnsub?.addEventListener("change", renderFans);

$("[data-fans-csv]")?.addEventListener("click", () => {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = fans.filter((f) => !f.unsubscribed_at)
    .map((f) => [f.name, f.email, f.phone, f.city, srcLabel(f.source), f.event_slug, fmt(f.created_at), f.lang === "en" ? "Inglés" : "Español"].map(cell).join(","));
  if (!rows.length) { say("No hay fans suscriptos para descargar.", true); return; }
  const csv = "﻿" + ["Nombre,Email,Teléfono,Ciudad,Cómo llegó,Evento,Alta,Idioma", ...rows].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `fans-${todayISO()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ── Vista: una sección a la vez, según el #hash (#resumen, #alumnos, #pedidos…) ──
const VIEW_DEFAULT = "resumen";
function showView() {
  const views = [...document.querySelectorAll(".admin-block[id]")];
  const id = decodeURIComponent((location.hash || "").slice(1));
  const target = views.find((v) => v.id === id) || views.find((v) => v.id === VIEW_DEFAULT);
  if (!target) return;
  views.forEach((v) => v.classList.toggle("is-current", v === target));
  document.querySelectorAll("[data-view-link]").forEach((a) => {
    const on = a.getAttribute("href") === `#${target.id}`;
    a.classList.toggle("is-current", on);
    if (on) {
      a.setAttribute("aria-current", "page");
      // En celular la lista es una fila con scroll: que se vea la sección actual
      const nav = a.parentElement;
      if (nav && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: a.offsetLeft - 12, behavior: "smooth" });
    } else a.removeAttribute("aria-current");
  });
  const title = target.querySelector(".admin-block__title")?.textContent.trim() || "Panel del Lab";
  $("[data-view-title]").textContent = title;
  document.title = `${title} — Panel Lab`;
}
window.addEventListener("hashchange", () => { showView(); window.scrollTo({ top: 0 }); });
showView();

// Contador en la barra lateral (ej. pedidos pendientes)
function setNavCount(key, n, what = "pendientes") {
  const el = document.querySelector(`[data-nav-count="${key}"]`);
  if (!el) return;
  el.textContent = String(n);
  el.hidden = !(Number(n) > 0);
  el.setAttribute("aria-label", `${n} ${what}`);
}

initBookings({ say, setCount: setNavCount });
initWaitlist({ say, setCount: setNavCount });
initMusic({ say, reloadShop: loadShop });

async function boot() {
  if (!hasSupabase() || !supabase) { say("Supabase no configurado.", true); return; }
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    msg.innerHTML = `Iniciá sesión con tu PIN de admin en <a href="alumnos.html">el espacio de alumnos</a>: te trae directo acá.`;
    return;
  }
  if (!(await isAdmin())) { say("Esta cuenta no tiene acceso al panel.", true); return; }

  say("");
  skipThisDevice(); // las visitas de Manu no se cuentan
  actions.hidden = false;
  pinbar.hidden = false;
  shopEl.hidden = false;
  $("[data-admin-nav]").hidden = false;
  showView(); // ahora que la barra se ve, ubicar la sección actual
  // El shop usa la lista de alumnos (selector del link de pago): primero alumnos
  await Promise.all([
    loadOverview().catch((e) => console.error("[admin] resumen", e)),
    reloadAll().then(() => loadShop()).catch((e) => console.error("[admin]", e)),
    loadSync().catch(() => {}),
    loadStats().catch((e) => console.error("[admin] números", e)),
    loadLeads().catch((e) => console.error("[admin] consultas", e)),
    loadBusy().catch((e) => console.error("[admin] fechas", e)),
    loadFans().catch((e) => console.error("[admin] fans", e)),
    loadBookings().catch((e) => console.error("[admin] pedidos de fecha", e)),
    loadWaitlist().catch((e) => console.error("[admin] lista de espera", e)),
    loadMusic().catch((e) => console.error("[admin] música", e)),
    loadTraffic(),
  ]);
}

boot().catch((err) => {
  console.error("[admin]", err);
  say("No se pudo cargar el panel.", true);
});
