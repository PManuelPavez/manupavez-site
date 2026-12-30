// js/features/player.js
// Reproductor fijo al pie: la música suena acá y sigue mientras se recorre la página.
// Usa el reproductor oficial de Spotify (iFrame API). No se carga nada de Spotify
// hasta que alguien toca play. Con sesión de Spotify suena entero; sin sesión, un adelanto.
import { track } from "../core/analytics.js";
import { t } from "../core/i18n.js";

const API = "https://open.spotify.com/embed/iframe-api/v1";
const cards = () => Array.from(document.querySelectorAll("[data-sb='releases'] .track-card"));

let dock, controller, apiReady, current = null, playing = false, request = 0;

export function spotifyUri(href = "") {
  const m = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(album|track|playlist)\/([A-Za-z0-9]+)/.exec(href);
  return m ? `spotify:${m[1]}:${m[2]}` : "";
}

const uriOf = (card) => spotifyUri(card?.getAttribute("href") || "");
const titleOf = (card) => card.querySelector(".track-card__title")?.textContent.trim() || "";

// Marca en el carrusel cuál está puesta y si está sonando
function paint() {
  cards().forEach((c) => {
    c.classList.toggle("is-current", c === current);
    c.classList.toggle("is-playing", c === current && playing);
  });
}

function setPlaying(value) {
  if (value === playing) return;
  playing = value;
  paint();
}

function loadApi() {
  apiReady ||= new Promise((resolve, reject) => {
    const fail = () => { apiReady = null; reject(new Error("spotify")); };
    const timer = setTimeout(fail, 8000);
    window.onSpotifyIframeApiReady = (api) => { clearTimeout(timer); resolve(api); };
    const s = document.createElement("script");
    s.src = API;
    s.async = true;
    s.onerror = () => { clearTimeout(timer); fail(); };
    document.head.appendChild(s);
  });
  return apiReady;
}

function build() {
  dock = document.createElement("section");
  dock.className = "mp-dock";
  dock.setAttribute("aria-label", t.player);
  dock.innerHTML = `
    <button class="mp-dock__btn" type="button" data-dock-prev aria-label="${t.playerPrev}">‹</button>
    <div class="mp-dock__frame"><p class="mp-dock__note" role="status"></p><div data-dock-embed></div></div>
    <button class="mp-dock__btn" type="button" data-dock-next aria-label="${t.playerNext}">›</button>
    <button class="mp-dock__btn" type="button" data-dock-close aria-label="${t.playerClose}">×</button>`;
  document.body.appendChild(dock);
  dock.querySelector("[data-dock-prev]").addEventListener("click", () => step(-1));
  dock.querySelector("[data-dock-next]").addEventListener("click", () => step(1));
  dock.querySelector("[data-dock-close]").addEventListener("click", closePlayer);
}

function step(dir) {
  const list = cards().filter(uriOf);
  if (!list.length) return;
  playCard(list[(list.indexOf(current) + dir + list.length) % list.length]);
}

// Si Spotify no carga (bloqueador, sin señal) queda el link directo
function showFallback(card) {
  const note = dock.querySelector(".mp-dock__note");
  const a = document.createElement("a");
  a.href = card.href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = t.listenOnSpotify;
  note.replaceChildren(a);
}

export async function playCard(card) {
  const uri = uriOf(card);
  if (!uri) return false;
  const id = ++request;
  if (!dock) build();
  playing = false;
  current = card;
  paint();
  dock.classList.add("is-open");
  document.body.classList.add("has-player");
  document.querySelector("[data-live-video]")?.remove(); // que no suenen dos cosas a la vez
  track("escuchar");

  if (controller) {
    controller.loadUri(uri);
    controller.play();
    return true;
  }
  dock.querySelector(".mp-dock__note").textContent = t.playerLoading(titleOf(card));
  try {
    const api = await loadApi();
    if (id !== request) return true; // ya eligieron otro o cerraron
    api.createController(dock.querySelector("[data-dock-embed]"), { uri, width: "100%", height: 80, theme: "dark" }, (c) => {
      controller = c;
      c.addListener("ready", () => {
        dock.querySelector(".mp-dock__note").textContent = "";
        if (dock.classList.contains("is-open")) c.play();
      });
      c.addListener("playback_update", (e) => setPlaying(!e.data.isPaused && dock.classList.contains("is-open")));
      if (uriOf(current) !== uri) c.loadUri(uriOf(current));
    });
  } catch {
    if (id === request) showFallback(card);
  }
  return true;
}

export function pausePlayer() {
  controller?.pause();
  setPlaying(false);
}

function closePlayer() {
  request++;
  pausePlayer();
  current = null;
  dock.classList.remove("is-open");
  document.body.classList.remove("has-player");
  paint();
}

// Tocar una tapa la pone; tocar la que está puesta la pausa o la sigue.
export function initPlayer(root) {
  root.addEventListener("click", (e) => {
    const card = e.target.closest(".track-card");
    if (!uriOf(card) || e.metaKey || e.ctrlKey || e.shiftKey) return; // abrir en otra pestaña sigue andando
    e.preventDefault();
    if (card !== current || !controller) return void playCard(card);
    if (!playing) document.querySelector("[data-live-video]")?.remove();
    controller.togglePlay();
  });
}

// Botón "Escuchar" de la portada: pone el primer lanzamiento de la lista.
// "ready" es la carga de esa lista: si tocan antes de que termine, espera.
export function initListenButton(ready) {
  const btn = document.querySelector("[data-listen]");
  btn?.addEventListener("click", async (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    await ready;
    const first = cards().find(uriOf);
    if (first) playCard(first);
    else location.href = btn.href; // sin lista de temas: a Spotify
  });
}
