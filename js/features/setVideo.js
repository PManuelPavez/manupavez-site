// js/features/setVideo.js
// Sets en video dentro de la página. YouTube se carga recién cuando alguien toca play.
import { track } from "../core/analytics.js";

export function videoFrame(id, title) {
  const frame = document.createElement("iframe");
  frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
  frame.title = title;
  frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
  frame.referrerPolicy = "strict-origin-when-cross-origin";
  track("ver-set");
  return frame;
}

// Booking: una pantalla grande y la lista de sets al lado. Cada botón [data-set] lleva el id
// del video; la lista es a mano (los sets elegidos), se edita en booking.html y en/booking.html.
export function initSetPicker() {
  const root = document.querySelector("[data-sets]");
  if (!root) return;
  const screen = root.querySelector("[data-sets-screen]");
  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-set]");
    if (!btn) return;
    const id = btn.dataset.set;
    screen.replaceChildren(videoFrame(id, btn.dataset.title));
    root.querySelectorAll(".bk-sets__item").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.set === id)));
    if (matchMedia("(max-width: 860px)").matches) screen.scrollIntoView({ behavior: "smooth", block: "center" });
  });
}
