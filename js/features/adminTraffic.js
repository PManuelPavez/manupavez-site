// adminTraffic.js — Panel → Visitas: cuánta gente entra, de dónde viene y qué toca.
// Lee admin_site_traffic (totales por día, sin datos de personas).
import { supabase } from "../data/supabaseClient.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const n = (v) => Number(v) || 0;
const num = (v) => n(v).toLocaleString("es-AR");
const day = (d) => new Date(`${d}T12:00:00-03:00`).toLocaleDateString("es-AR", { day: "numeric", month: "short" });

const PAGES = {
  home: "Inicio", clinicas: "Frequency Lab", aplicar: "Aplicar al Lab", shop: "Shop", beat: "Frequency Beat", patrones: "Guía de patrones", bio: "Sobre Manu",
  booking: "Booking", presskit: "Presskit", pergamino: "Entradas Pergamino",
  "home-en": "Inicio (inglés)", "bio-en": "Sobre Manu (inglés)", "booking-en": "Booking (inglés)", "presskit-en": "Presskit (inglés)",
};
const SOURCES = {
  directo: "Directo o sin dato", instagram: "Instagram", google: "Google", facebook: "Facebook", whatsapp: "WhatsApp",
  youtube: "YouTube", spotify: "Spotify", soundcloud: "SoundCloud", tiktok: "TikTok", mail: "Mail", otros: "Otros sitios",
};

const bars = (rows, empty) => {
  const list = rows.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!list.length) return `<p class="admin-note">${esc(empty)}</p>`;
  const max = list[0][1];
  return `<ul class="tr-bars">${list.map(([label, v]) => `<li><span class="tr-bars__fill" data-w="${Math.round((v / max) * 100)}"></span><span>${esc(label)}</span><strong>${num(v)}</strong></li>`).join("")}</ul>`;
};
// Pasos de un recorrido, en orden (no se ordenan por cantidad)
const steps = (title, rows) => `<div class="tr-card"><h3 class="admin-h3">${esc(title)}</h3><ol class="tr-steps">${rows.map(([label, v]) => `<li><strong>${num(v)}</strong><span>${esc(label)}</span></li>`).join("")}</ol></div>`;

export function trendText(t) {
  const now = n(t.visits), before = n(t.visits_prev);
  // Sin un período anterior completo la comparación engaña
  const full = t.since && (Date.now() - Date.parse(`${t.since}T12:00:00-03:00`)) / 86400_000 >= 2 * t.days - 1;
  if (!full || !before) return "Todavía sin período anterior para comparar";
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? "Igual que el período anterior" : `${pct > 0 ? "+" : ""}${pct}% contra el período anterior`;
}

function render(t) {
  const ev = t.events || {}, pg = t.pages || {};
  const visits = n(t.visits);
  const max = Math.max(1, ...t.by_day.map((d) => n(d.visits)));
  $("[data-traffic-body]").innerHTML = `
    <div class="tr-card">
      <p class="ov-big">${num(visits)} ${visits === 1 ? "visita" : "visitas"}</p>
      <p class="ov-line">${esc(trendText(t))}${visits ? ` · ${Math.round((n(t.visits_mobile) / visits) * 100)}% desde el celular` : ""}</p>
      <div class="tr-days" role="img" aria-label="Visitas por día, máximo ${num(max)}">${t.by_day.map((d) => `<i data-h="${Math.max(2, Math.round((n(d.visits) / max) * 100))}" title="${esc(day(d.day))}: ${num(d.visits)}"></i>`).join("")}</div>
      <p class="tr-axis"><span>${esc(day(t.by_day[0].day))}</span><span>hoy</span></p>
    </div>
    <div class="tr-grid">
      ${steps("Camino al Lab", [
        ["vieron la página del Lab", n(pg.clinicas)],
        ["tocaron «Quiero mi lugar»", n(ev["lab-quiero-lugar"])],
        ["abrieron la compra en el shop (cualquier producto)", n(ev["shop-checkout"])],
        ["pasaron a pagar (cualquier producto)", n(ev["shop-pago"])],
        ["mandaron una consulta", n(ev["lab-aplicacion-clinicas"]) + n(ev["lab-aplicacion-aplicar"])],
      ])}
      ${steps("Camino al booking", [
        ["vieron la página de booking", n(pg.booking) + n(pg["booking-en"])],
        ["tocaron «Pedir fecha»", n(ev["booking-pedir-fecha"])],
        ["mandaron el pedido", n(ev["booking-enviado"])],
        ["escribieron por WhatsApp", n(ev.whatsapp)],
        ["bajaron el presskit", n(ev["presskit-descarga"])],
      ])}
      ${steps("Frequency Beat", [
        ["entraron", n(pg.beat)],
        ["le dieron play", n(ev["beat-play"])],
        ["guardaron su groove", n(ev["beat-guardar"])],
        ["pasaron al Lab", n(ev["beat-al-lab"])],
      ])}
      ${steps("Guía de patrones", [
        ["la vieron", n(pg.patrones)],
        ["pasaron al Beat", n(ev["patrones-al-beat"])],
        ["pasaron al Lab", n(ev["patrones-al-lab"])],
      ])}
    </div>
    <div class="tr-grid">
      <div class="tr-card"><h3 class="admin-h3">De dónde llegan</h3>
        ${t.sources.length ? `<table class="admin-table tr-table"><thead><tr><th scope="col">Origen</th><th scope="col">Visitas</th><th scope="col">Interés en el Lab</th><th scope="col">Booking</th></tr></thead>
        <tbody>${t.sources.map((s) => `<tr><th scope="row">${esc(SOURCES[s.source] || s.source)}</th><td>${num(s.visits)}</td><td>${num(s.lab)}</td><td>${num(s.booking)}</td></tr>`).join("")}</tbody></table>` : `<p class="admin-note">Todavía no hay visitas.</p>`}
      </div>
      <div class="tr-card"><h3 class="admin-h3">Páginas más vistas</h3>${bars(Object.entries(pg).map(([k, v]) => [PAGES[k] || k, n(v)]), "Todavía no hay visitas.")}</div>
      <div class="tr-card"><h3 class="admin-h3">Se fueron a escucharte y seguirte</h3>${bars([["Spotify", n(ev.spotify)], ["YouTube", n(ev.youtube)], ["SoundCloud", n(ev.soundcloud)], ["Instagram", n(ev.instagram)]], "Todavía no hay clics.")}
        <p class="ov-line">Escucharon en la web: <strong>${num(ev.escuchar)}</strong> · Vieron un set: <strong>${num(ev["ver-set"])}</strong></p>
        <p class="ov-line">Se anotaron como fans: <strong>${num(ev["fans-alta"])}</strong></p></div>
    </div>`;
  // La CSP del panel bloquea style="" en el HTML: los tamaños se ponen desde acá
  document.querySelectorAll("[data-traffic-body] [data-w]").forEach((el) => { el.style.width = `${el.dataset.w}%`; });
  document.querySelectorAll("[data-traffic-body] [data-h]").forEach((el) => { el.style.height = `${el.dataset.h}%`; });
}

export async function fetchTraffic(days) {
  const { data, error } = await supabase.rpc("admin_site_traffic", { p_days: days });
  if (error) throw error;
  return data;
}

let asked = 0;
export async function loadTraffic() {
  const box = $("[data-traffic]");
  const mine = ++asked; // si cambia el período a mitad de camino, gana el último
  box.hidden = false;
  try {
    const t = await fetchTraffic(Number($("[data-traffic-days]").value));
    if (mine === asked) render(t);
  } catch (e) {
    console.error("[admin] visitas", e);
    if (mine === asked) $("[data-traffic-body]").innerHTML = `<p class="admin-note">No se pudieron cargar las visitas.</p>`;
  }
}
$("[data-traffic-days]")?.addEventListener("change", loadTraffic);
