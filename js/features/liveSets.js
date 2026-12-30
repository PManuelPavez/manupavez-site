// js/features/liveSets.js
// Acordeón de la sección Live Sets (estilo Nacho Scoppa).
// Click en un trigger abre su panel y cierra los demás. El hover (CSS) ya
// muestra la preview; acá manejamos el estado "abierto" persistente y el aria.

import { videoFrame } from "./setVideo.js";
import { pausePlayer } from "./player.js";

// El video se carga recién al tocar "Ver el set", y nunca suenan dos cosas a la vez
function watch(btn) {
  document.querySelector("[data-live-video]")?.remove();
  pausePlayer();
  const box = document.createElement("div");
  box.className = "live-sets__video";
  box.dataset.liveVideo = "";
  box.append(videoFrame(btn.dataset.liveWatch, btn.dataset.title));
  btn.before(box);
}

export function initLiveSets() {
  const list = document.querySelector("[data-sb='live-sets']");
  if (!list) return;

  // Delegación: el contenido se renderiza async desde content.js
  list.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-live-watch]");
    if (btn) return watch(btn);

    const trigger = e.target.closest("[data-live-trigger]");
    if (!trigger || !list.contains(trigger)) return;

    const row = trigger.closest("[data-live-row]");
    if (!row) return;

    const willOpen = !row.classList.contains("is-open");

    // Cerrar el resto
    list.querySelectorAll("[data-live-row].is-open").forEach((r) => {
      if (r !== row) {
        r.classList.remove("is-open");
        const t = r.querySelector("[data-live-trigger]");
        if (t) t.setAttribute("aria-expanded", "false");
      }
    });

    document.querySelector("[data-live-video]")?.remove(); // al cerrar o cambiar, deja de sonar
    row.classList.toggle("is-open", willOpen);
    trigger.setAttribute("aria-expanded", String(willOpen));
  });
}
