// adminBooking.js — Panel → Pedidos de fecha (booking_leads): lista y estado de cada pedido.
import { supabase } from "../data/supabaseClient.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TYPE = { club: "Club nocturno", festival: "Festival", "fiesta-privada": "Fiesta privada", "open-air": "Evento al aire libre", after: "After party", clinica: "Clínica / Mentoría", otro: "Otro" };
const STATUS = { nuevo: "Nuevo", respondido: "Respondido", confirmado: "Confirmado", descartado: "Descartado" };
const longDay = (d) => new Date(`${d}T12:00:00-03:00`).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const stamp = (d) => new Date(d).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });

let list = [];
let say = () => {};
let setCount = () => {};

const replyUrl = (l) => `mailto:${encodeURIComponent(l.email)}?subject=${encodeURIComponent(l.lang === "en" ? "Your booking request — Manu Pavez" : "Tu pedido de fecha — Manu Pavez")}`;

function render() {
  const all = $("[data-bookings-all]").checked;
  const rows = list.filter((l) => all || l.status !== "descartado");
  const fresh = list.filter((l) => l.status === "nuevo").length;
  setCount("booking", fresh, "sin responder");
  $("[data-bookings-count]").textContent = `${list.length} ${list.length === 1 ? "pedido" : "pedidos"}${fresh ? ` · ${fresh} sin responder` : ""}`;
  $("[data-bookings-rows]").innerHTML = rows.length ? rows.map((l) => `<tr${l.status === "descartado" ? ' class="is-off"' : ""}>
      <th scope="row">${esc(l.name)}<small><a href="${esc(replyUrl(l))}">${esc(l.email)}</a></small></th>
      <td>${esc(TYPE[l.event_type] || "—")}<small>${l.event_date ? esc(longDay(l.event_date)) : "Sin fecha elegida"}${l.lang === "en" ? " · en inglés" : ""}</small></td>
      <td class="admin-cell-msg">${esc(l.message)}</td>
      <td>${esc(stamp(l.created_at))}</td>
      <td><select data-booking-status="${esc(l.id)}" aria-label="Estado del pedido de ${esc(l.name)}">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === l.status ? " selected" : ""}>${v}</option>`).join("")}</select></td>
    </tr>`).join("")
    : `<tr><td colspan="5" class="admin-empty">${list.length ? "Solo quedan pedidos descartados." : "Todavía no llegó ningún pedido. Los anteriores a esta sección están en tu mail."}</td></tr>`;
}

export async function loadBookings() {
  const { data, error } = await supabase.from("booking_leads")
    .select("id,name,email,event_type,message,event_date,lang,status,created_at")
    .order("created_at", { ascending: false }).limit(500);
  $("[data-bookings]").hidden = false;
  if (error) { $("[data-bookings-rows]").innerHTML = `<tr><td colspan="5" class="admin-empty">No se pudieron cargar los pedidos.</td></tr>`; return; }
  list = data || [];
  render();
}

export function initBookings(opts) {
  ({ say, setCount } = opts);
  $("[data-bookings-all]").addEventListener("change", render);
  $("[data-bookings-rows]").addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-booking-status]");
    const lead = sel && list.find((l) => l.id === sel.dataset.bookingStatus);
    if (!lead) return;
    sel.disabled = true;
    const { data, error } = await supabase.from("booking_leads").update({ status: sel.value }).eq("id", lead.id).select("id");
    if (error || !data?.length) {
      sel.disabled = false;
      sel.value = lead.status;
      say(`No se pudo guardar: ${error?.message || "volvé a entrar al panel"}`, true);
      return;
    }
    lead.status = sel.value;
    say(`Pedido de ${lead.name}: ${STATUS[lead.status].toLowerCase()}.`);
    render();
  });
}
