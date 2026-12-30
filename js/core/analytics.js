// analytics.js — Visitas y clics, contados en la base propia (panel → Visitas).
// Sin cookies y sin identificar a nadie: solo suma totales por día (RPC site_hit).
// De la visita se recuerda una palabra, "de dónde vino", mientras la pestaña está abierta.
// Para sumar un clic nuevo: agregarlo acá Y en la lista de site_hit (base), si no se ignora.

const CLICKS = [
  ['a[href*="shop.html?comprar="]', "lab-quiero-lugar"],
  ["[data-booking-open], [data-booking-go]", "booking-pedir-fecha"],
  [".bk-cal__day.is-free", "booking-calendario-dia"],
  ['a[href*="wa.me/"]', "whatsapp"],
  ['[data-sb="presskit-download"]', "presskit-descarga"],
  ['[data-page="beat"] a[href*="aplicar.html"]', "beat-al-lab"],
  ['[data-page="patrones"] a[href*="frequency-beat.html"]', "patrones-al-beat"],
  ['[data-page="patrones"] a[href*="clinicas.html"]', "patrones-al-lab"],
  ['a[href*="open.spotify.com"]:not(.track-card):not([data-listen])', "spotify"],
  ['a[href*="youtube.com"], a[href*="youtu.be"]', "youtube"],
  ['a[href*="soundcloud.com"]', "soundcloud"],
  ['a[href*="instagram.com"]', "instagram"],
];

// Se compara contra utm_source y contra el sitio desde el que llegó
const SOURCES = [
  ["instagram", /^(ig|insta.*)$|instagram/],
  ["facebook", /^fb$|facebook/],
  ["whatsapp", /^wa$|wa\.me|whatsapp/],
  ["mail", /^(e?mail|newsletter)$|^mail\.|outlook/],
  ["youtube", /youtu/],
  ["spotify", /spotify/],
  ["soundcloud", /soundcloud/],
  ["tiktok", /tiktok/],
  ["google", /google/],
];
const KEY = "mp_origen";
const LIVE = /^(www\.)?manupavez\.com$/;
const LOCAL = /^(localhost|127\.0\.0\.1)$/;
let source = "directo";
let on = false;

const match = (s) => SOURCES.find(([, re]) => re.test(s))?.[0] || "otros";

function pageName() {
  const file = location.pathname.split("/").pop().replace(/\.html$/, "") || "index";
  const name = { index: "home", "frequency-beat": "beat", "patrones-de-bateria": "patrones" }[file] || file;
  return /\/en\//.test(location.pathname) ? `${name}-en` : name;
}

function detectSource() {
  const utm = new URLSearchParams(location.search).get("utm_source");
  if (utm) return match(utm.toLowerCase());
  let host = "";
  try { host = new URL(document.referrer).hostname.toLowerCase(); } catch { /* sin origen */ }
  if (host && host !== location.hostname) return match(host);
  // El navegador interno de Instagram a veces no dice de dónde viene
  return /Instagram/.test(navigator.userAgent) ? "instagram" : "directo";
}

function send(kind, name, isNew = false) {
  const body = { p_kind: kind, p_name: name, p_source: source, p_mobile: matchMedia("(max-width: 760px)").matches, p_new: isNew };
  if (LOCAL.test(location.hostname)) return console.debug("[visitas]", JSON.stringify(body)); // en la compu no se cuenta
  const { url, anonKey } = window.MP_SUPABASE || {};
  if (!url || !anonKey) return;
  fetch(`${url}/rest/v1/rpc/site_hit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    body: JSON.stringify(body),
    keepalive: true, // llega aunque el clic lleve a otra página
  }).catch(() => {});
}

// Los equipos donde Manu entró al panel no suman visitas
export function skipThisDevice() {
  try { localStorage.setItem("mp_no_contar", "1"); } catch { /* sin almacenamiento */ }
}
function skipped() {
  if (!LIVE.test(location.hostname) && !LOCAL.test(location.hostname)) return true;
  if (navigator.webdriver || /bot|crawl|spider|lighthouse|headless/i.test(navigator.userAgent)) return true;
  try { return localStorage.getItem("mp_no_contar") === "1"; } catch { return false; }
}

// De dónde llegó esta visita ("instagram", "google", "directo"…)
export const visitSource = () => source;

export function track(name) {
  if (!on) return;
  try { send("event", name); } catch { /* nunca rompe la página */ }
}

export function initAnalytics() {
  if (on || skipped()) return;
  on = true;

  let saved = null;
  try { saved = sessionStorage.getItem(KEY); } catch { /* sin almacenamiento */ }
  // Un link marcado (utm_source) siempre manda, aunque la pestaña ya tuviera otro origen
  source = (!new URLSearchParams(location.search).has("utm_source") && saved) || detectSource();
  try { sessionStorage.setItem(KEY, source); } catch { /* idem */ }
  // Una pestaña nueva abierta desde la propia web no es otra visita
  let internal = false;
  try { internal = new URL(document.referrer).hostname === location.hostname; } catch { /* sin origen */ }
  send("page", pageName(), !saved && !internal);

  document.addEventListener("click", (e) => {
    const hit = CLICKS.find(([sel]) => e.target.closest?.(sel));
    if (hit) track(hit[1]);
  }, { capture: true });
}
