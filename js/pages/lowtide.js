// lowtide.js — /lowtide.html: página del sello y temas a la venta (products + music_releases).
// La compra la hace el shop de siempre (shop.html?comprar=…) y la entrega, descarga.html.
// Oculta por ahora: sin contador de visitas. Al lanzarla, sumar "lowtide" a site_hit() y a analytics.js.
import { initFanSignup } from "../features/fanSignup.js";

const { url, anonKey } = window.MP_SUPABASE || {};
const root = document.querySelector("[data-music]");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (n) => `USD ${Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 })}`;
const file = (path) => `${url}/storage/v1/object/public/musica-publica/${path.split("/").map(encodeURIComponent).join("/")}`;

const pesos = (n, mep) => (mep ? `≈ $${Math.round(n * mep).toLocaleString("es-AR")} hoy` : "");
const buyUrl = (p) => `shop.html?comprar=${encodeURIComponent(p.slug)}`;

// Tracks de un EP: cada uno se escucha y se compra por separado
function trackRow(t) {
  const prev = t.music_releases.preview_path;
  return `<li id="${esc(t.slug)}">
      ${prev ? `<button type="button" class="mu-track__play" data-play="${esc(file(prev))}" data-name="${esc(t.name)}" aria-pressed="false" aria-label="Escuchar un fragmento de ${esc(t.name)}"><span data-label>Escuchar</span><progress max="1" value="0" aria-hidden="true"></progress></button>` : ""}
      <span class="mu-track__name">${esc(t.name)}</span>
      <span class="mu-track__price">${usd(t.price_usd)}</span>
      <a class="mp-btn ghost" href="${buyUrl(t)}" aria-label="Comprar ${esc(t.name)} por ${usd(t.price_usd)}">COMPRAR</a>
    </li>`;
}

function item(p, mep, tracks) {
  const r = p.music_releases;
  const apart = tracks.reduce((sum, t) => sum + Number(t.price_usd), 0);
  const detail = [tracks.length ? `EP completo, ${tracks.length} tracks` : "", pesos(p.price_usd, mep), apart > p.price_usd ? `Por separado, ${usd(apart)}` : ""].filter(Boolean);
  const year = r.released_on ? r.released_on.slice(0, 4) : "";
  const facts = [r.genre, r.bpm ? `${r.bpm} BPM` : "", r.music_key, year].filter(Boolean).join(", ");
  const img = r.cover_path ? `<img src="${esc(file(r.cover_path))}" alt="" width="1000" height="1000" loading="lazy" decoding="async" />` : "";
  const cover = r.preview_path
    ? `<button type="button" class="mu-cover" data-play="${esc(file(r.preview_path))}" data-name="${esc(p.name)}" aria-pressed="false" aria-label="Escuchar un fragmento de ${esc(p.name)}">${img}<span class="mu-cover__play" data-label>Escuchar</span><progress max="1" value="0" aria-hidden="true"></progress></button>`
    : `<div class="mu-cover">${img}</div>`;
  return `<article class="mu-item" id="${esc(p.slug)}">
      ${cover}
      <div class="mu-item__text">
        <h2><span>Manu Pavez</span> ${esc(p.name)}</h2>
        ${facts ? `<p class="mu-item__facts">${esc(facts)}</p>` : ""}
        ${p.description ? `<p class="mu-item__desc">${esc(p.description)}</p>` : ""}
        <div class="mu-item__buy">
          <p class="mu-price">${usd(p.price_usd)}${detail.map((d) => `<small>${esc(d)}</small>`).join("")}</p>
          <a class="mp-btn primary" href="${buyUrl(p)}" aria-label="Comprar ${esc(p.name)} por ${usd(p.price_usd)}">${tracks.length ? "COMPRAR EL EP" : "COMPRAR"}</a>
        </div>
        ${tracks.length ? `<ul class="mu-tracks" aria-label="Tracks de ${esc(p.name)}">${tracks.map(trackRow).join("")}</ul>` : ""}
      </div>
    </article>`;
}

// Un solo reproductor: al tocar otra tapa, la anterior se detiene
const audio = new Audio();
audio.preload = "none";
let playing = null;
function mark(btn, on, label) {
  btn.setAttribute("aria-pressed", String(on));
  btn.setAttribute("aria-label", `${on ? "Pausar" : "Escuchar un fragmento de"} ${btn.dataset.name}`);
  btn.querySelector("[data-label]").textContent = label || (on ? "Pausar" : "Escuchar");
}
root.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-play]");
  if (!btn) return;
  if (playing === btn && !audio.paused) { audio.pause(); return; }
  if (playing !== btn) {
    if (playing) { mark(playing, false); playing.querySelector("progress").value = 0; }
    playing = btn;
    audio.src = btn.dataset.play;
  }
  audio.play().catch((err) => { if (err.name !== "AbortError") mark(btn, false, "No se pudo reproducir"); });
});
audio.addEventListener("play", () => playing && mark(playing, true));
audio.addEventListener("pause", () => playing && mark(playing, false));
audio.addEventListener("ended", () => { if (playing) playing.querySelector("progress").value = 0; });
audio.addEventListener("timeupdate", () => {
  if (playing && audio.duration) playing.querySelector("progress").value = audio.currentTime / audio.duration;
});

// El agua se mueve solo si la persona no pidió menos movimiento, y se frena cuando no se ve
const water = document.querySelector("[data-water]");
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  water.src = matchMedia("(max-aspect-ratio: 1/1)").matches ? "video/lowtide-agua-m.mp4" : "video/lowtide-agua.mp4";
  let onScreen = true;
  const sync = () => { if (onScreen && !document.hidden) water.play().catch(() => {}); else water.pause(); };
  new IntersectionObserver((entries) => { onScreen = entries.at(-1).isIntersecting; sync(); }).observe(water);
  // Al volver a la pestaña, o cuando recién terminó de cargar, retoma solo
  document.addEventListener("visibilitychange", sync);
  water.addEventListener("canplay", sync);
  sync();
}
initFanSignup();

// Pesos: solo de referencia, el monto real lo fija el servidor al comprar
async function loadMep() {
  try {
    const v = Number((await (await fetch("https://dolarapi.com/v1/dolares/bolsa", { signal: AbortSignal.timeout(4000) })).json())?.venta);
    return v > 100 ? v : null;
  } catch { return null; }
}

// Mientras no haya temas cargados en el panel se anuncia el primero
const FIRST_TRACKS = [
  ["Decisiones (AM Mix)", "6:51"],
  ["Decisiones (Original Mix)", "6:40"],
  ["Confident Propulsive (Original Mix)", "6:40"],
  ["Confident Propulsive (AM Mix)", "6:54"],
];
const FIRST = `<article class="mu-item">
    <div class="mu-cover"><img src="img/lowtide/lt001.webp" alt="Tapa del LT001: la LT fucsia sobre agua cian" width="1200" height="1200" loading="lazy" decoding="async" /></div>
    <div class="mu-item__text">
      <h2><span>Manu Pavez</span> Decisiones</h2>
      <p class="mu-item__facts">Lowtide 001. Llega en 2027.</p>
      <div class="mu-item__buy">
        <p class="mu-price">${usd(6)}<small>EP completo, 4 tracks</small></p>
        <a class="mp-btn primary" href="#aviso">AVISAME CUANDO SALGA</a>
      </div>
      <ol class="mu-tracks mu-tracks--soon" aria-label="Tracks de Decisiones">${FIRST_TRACKS.map(([name, time]) =>
        `<li><span class="mu-track__name">${name}</span><span class="mu-track__time">${time}</span><span class="mu-track__price">${usd(2)}</span></li>`).join("")}</ol>
    </div>
  </article>`;

async function boot() {
  const query = "select=id,slug,name,description,price_usd,music_releases!inner(genre,bpm,music_key,released_on,cover_path,preview_path,ep_id,track_no)&category=eq.musica&active=is.true&price_usd=not.is.null&order=sort.desc";
  const [res, mep] = await Promise.all([
    fetch(`${url}/rest/v1/products?${query}`, { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` } }),
    loadMep(),
  ]);
  if (!res.ok) throw new Error(`products ${res.status}`);
  const list = await res.json();
  if (list.length) {
    const cta = document.querySelector("[data-hero-cta]");
    cta.textContent = "ESCUCHAR";
    cta.href = "#temas";
  }
  // Un track se muestra adentro de su EP; si el EP no está a la venta, va suelto
  const ids = new Set(list.map((p) => p.id));
  const inEp = (p) => ids.has(p.music_releases.ep_id);
  const tracksOf = (ep) => list.filter((t) => t.music_releases.ep_id === ep.id)
    .sort((a, b) => (a.music_releases.track_no ?? 99) - (b.music_releases.track_no ?? 99));
  root.innerHTML = list.length
    ? list.filter((p) => !inEp(p)).map((p) => item(p, mep, tracksOf(p))).join("")
    : FIRST;
}
boot().catch((err) => {
  console.error("[musica]", err);
  root.innerHTML = `<p class="mu-empty">No se pudo cargar la música. Recargá la página para probar de nuevo.</p>`;
});
