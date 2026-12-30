import { $ } from "../core/dom.js";
import { locale, siteUrl, t } from "../core/i18n.js";
import { addStructuredData, eventSchema } from "../core/structuredData.js";

/**
 * Fechas en vivo dinámicas.
 * Lee /eventos.json (generado por automation.py desde Google Sheets) y
 * renderiza la lista de próximas fechas en el contenedor [data-eventos].
 *
 * Estructura esperada de cada evento:
 *   { "fecha": "...", "lugar": "...", "ciudad": "...", "tickets": "..." | null, "flyer": "..." (opcional) }
 * Opcionales: "warmup_horas": 3 (se lee "Warm up, 3 horas"); "horario", "sigue" y "direccion" solo los usa
 * el mail a fans (dateMail.js).
 * "tickets" y "flyer" pueden ser rutas del sitio (ej. "pergamino.html") o URLs completas.
 */

// Escape básico para no inyectar HTML crudo desde la planilla.
function esc(valor) {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Convierte el texto de la planilla en un Date LOCAL (sin corrimiento por UTC).
// Soporta "YYYY-MM-DD" y "DD/MM/YYYY". Devuelve null si no reconoce el formato.
function aDateLocal(fecha) {
  const txt = String(fecha ?? "").trim();
  let m = txt.match(/^(\d{4})-(\d{2})-(\d{2})$/); // YYYY-MM-DD
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = txt.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); // DD/MM/YYYY
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  return null;
}

// Formatea la fecha a algo legible (ej: "15 jul 2026"); si no parsea, deja el texto original.
function formatearFecha(fecha) {
  const d = aDateLocal(fecha);
  if (!d) return esc(fecha);
  return d.toLocaleDateString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

// Rutas del sitio ("pergamino.html") → URL desde la raíz, así funcionan también desde /en/.
// Links externos (https://...) se abren en otra pestaña.
const esExterno = (url) => /^https?:\/\//i.test(url) && !url.startsWith(location.origin);
const resolver = (url) => (/^https?:\/\//i.test(url) ? url : siteUrl(url));

// true si la fecha ya pasó (comparando solo el día, hora local)
function yaPaso(ev) {
  const d = aDateLocal(ev.fecha);
  if (!d) return false;
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  return d < hoy;
}

function plantillaEvento(ev, pasado = false) {
  const fecha = formatearFecha(ev.fecha);
  const lugar = esc(ev.lugar);
  const ciudad = esc(ev.ciudad);
  const horas = Number(ev.warmup_horas) || 0;
  const tickets = !pasado && ev.tickets ? String(ev.tickets) : "";
  const cta = pasado
    ? `<span class="muted show-soon">${t.pastShow}</span>`
    : tickets
    ? `<a class="mp-btn primary show-cta" href="${esc(resolver(tickets))}"${esExterno(tickets) ? ' target="_blank" rel="noopener"' : ""}>${t.buyTicket}</a>`
    : `<span class="muted show-soon">${t.comingSoon}</span>`;
  const flyer = ev.flyer
    ? `<a class="show-flyer" href="${esc(resolver(tickets || ev.flyer))}"${tickets && esExterno(tickets) ? ' target="_blank" rel="noopener"' : ""} tabindex="-1" aria-hidden="true"><img src="${esc(resolver(ev.flyer))}" alt="${esc(t.flyerAlt(ev.lugar || ""))}" width="1200" height="400" loading="lazy" decoding="async" /></a>`
    : "";

  // OJO: NO ponemos la clase `reveal` acá porque la inyección ocurre DESPUÉS
  // del init de scrollytelling.js (que escanea `.reveal` al cargar la página).
  // Las filas se animan con el IntersectionObserver de revelarFilas() abajo.
  return `
    <article class="show-row${flyer ? " show-row--flyer" : ""}${pasado ? " show-row--past" : ""}">
      ${flyer}
      <span class="show-date">${fecha}</span>
      <span class="show-venue">${lugar}${ciudad ? ` · ${ciudad}` : ""}${horas ? `<small class="show-set">${esc(t.warmup(horas))}</small>` : ""}</span>
      ${cta}
    </article>`;
}

// Anima las filas recién inyectadas con un fade-up sutil.
// Usamos IntersectionObserver (NO ScrollTrigger) porque las filas se inyectan
// DESPUÉS del init de GSAP: al crear un trigger con `toggleActions: play none none none`
// si ya estás dentro del viewport, no auto-dispara el "enter" y la fila se queda
// en opacity 0. IO sí maneja correctamente el caso "ya estoy adentro al registrarme".
function revelarFilas(cont) {
  const filas = [...cont.querySelectorAll(".show-row")];
  if (!filas.length) return;

  const { gsap, ScrollTrigger } = window;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  // Fallback: sin GSAP, con reduce-motion o sin IO → todo visible, sin animar.
  if (!gsap || reduce || !("IntersectionObserver" in window)) {
    filas.forEach((f) => f.classList.add("is-visible"));
    return;
  }

  // Estado inicial: ocultas y un poco desplazadas hacia abajo.
  gsap.set(filas, { autoAlpha: 0, y: 32 });

  // Stagger según el orden en que cada fila entra al viewport.
  let revealCount = 0;
  const io = new IntersectionObserver(
    (entries, obs) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        gsap.to(entry.target, {
          autoAlpha: 1,
          y: 0,
          duration: 0.7,
          ease: "power2.out",
          delay: revealCount++ * 0.08,
          onComplete: () => entry.target.classList.add("is-visible"),
        });
        obs.unobserve(entry.target);
      }
    },
    { threshold: 0.15 }
  );

  filas.forEach((f) => io.observe(f));

  // Recalcular triggers del resto del sitio (el alto del DOM cambió).
  ScrollTrigger?.refresh();
}

export async function initEventos() {
  const cont = $("[data-eventos]");
  if (!cont) return;

  try {
    // cache:no-cache para tomar siempre el eventos.json más reciente.
    const res = await fetch(siteUrl("eventos.json"), { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const eventos = await res.json();

    const lista = Array.isArray(eventos) ? eventos : [];
    const proximos = lista.filter((ev) => !yaPaso(ev));
    // Pasados: los más recientes primero, máximo 3
    const pasados = lista.filter(yaPaso).sort((a, b) => aDateLocal(b.fecha) - aDateLocal(a.fecha)).slice(0, 3);

    // Google puede mostrar estas fechas en los resultados
    const conFecha = proximos.filter((ev) => ev.lugar && aDateLocal(ev.fecha));
    if (conFecha.length) {
      addStructuredData("eventos", { "@graph": conFecha.map((ev) => eventSchema(ev, aDateLocal(ev.fecha).toLocaleDateString("en-CA"))) });
    }

    if (!proximos.length && !pasados.length) {
      cont.innerHTML = `<p class="muted">${t.noShows}</p>`;
      return;
    }

    cont.innerHTML =
      (proximos.length ? proximos.map((ev) => plantillaEvento(ev)).join("") : `<p class="muted">${t.noShows}</p>`) +
      (pasados.length ? `<h3 class="show-past-title">${t.pastTitle}</h3>${pasados.map((ev) => plantillaEvento(ev, true)).join("")}` : "");

    // Las filas se inyectan DESPUÉS del init de GSAP, así que su fade-up no se
    // registró en scrollytelling.js. Lo creamos acá explícitamente.
    revelarFilas(cont);
  } catch (error) {
    cont.innerHTML = `<p class="muted">${t.showsError}</p>`;
    console.error("[eventos]", error);
  }
}
