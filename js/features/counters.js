import { locale } from "../core/i18n.js";

// Counters animados on-scroll. Los que tienen data-stat (años, seguidores, reproducciones,
// oyentes, sellos) se calculan con js/data/siteStats.js: panel admin + Spotify/YouTube.
// data-count-to del HTML queda como respaldo si algo no carga.
export function initCounters() {
  const nodes = Array.from(document.querySelectorAll("[data-counter]"));
  if (!nodes.length) return;

  const fmt = (n) => Math.round(n).toLocaleString(locale);
  const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Rellena los números reales (no bloquea: si falla, queda el respaldo del HTML)
  hydrateStats(nodes);

  const animate = (el) => {
    const to = Number(el.dataset.countTo || 0);
    const suffix = el.dataset.countSuffix || "";
    if (prefersReduced || !to) {
      el.textContent = fmt(to) + suffix;
      return;
    }

    const duration = 1500;
    const start = performance.now();
    const tick = (now) => {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3); // easeOutCubic
      el.textContent = fmt(to * eased) + suffix;
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  const io = new IntersectionObserver(
    (entries, obs) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        // Si el target dinámico todavía no cargó, esperamos un toque
        const run = () => animate(entry.target);
        // Si el número real todavía no llegó, esperamos (máx. 3 s) y si no, va el respaldo
        const started = performance.now();
        const waitReady = () => {
          if (entry.target.dataset.countReady === "pending" && performance.now() - started < 3000) {
            setTimeout(waitReady, 150);
          } else {
            run();
          }
        };
        waitReady();
        obs.unobserve(entry.target);
      }
    },
    { threshold: 0.4 }
  );

  nodes.forEach((n) => io.observe(n));
}

async function hydrateStats(nodes) {
  const dynamic = nodes.filter((n) => n.dataset.stat);
  if (!dynamic.length) return;
  dynamic.forEach((n) => (n.dataset.countReady = "pending"));

  try {
    // Import dinámico: solo las páginas con números cargan Supabase y estos datos
    const [{ supabase }, { loadStatsSources, computeStats }] = await Promise.all([
      import("../data/supabaseClient.js"),
      import("../data/siteStats.js"),
    ]);
    const { row, auto } = await loadStatsSources(supabase);
    const stats = computeStats(row, auto);
    for (const n of dynamic) {
      const val = stats[n.dataset.stat];
      if (val) n.dataset.countTo = String(val);
    }
  } catch (err) {
    console.warn("counters: uso los números de respaldo", err);
  } finally {
    dynamic.forEach((n) => (n.dataset.countReady = "ready"));
  }
}
