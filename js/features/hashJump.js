// Al llegar con #seccion desde otra página (menú): los lanzamientos y sets cargan después
// y empujan la sección hacia abajo. Se vuelve a acomodar mientras la página crece,
// hasta 4 s o hasta que la persona toque / scrollee.
export function initHashJump() {
  const id = decodeURIComponent(location.hash.slice(1));
  const target = id && document.getElementById(id);
  if (!target || !("ResizeObserver" in window)) return;

  const jump = () => {
    if (window.__mpLenis?.scrollTo) {
      const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
      window.__mpLenis.resize?.();
      window.__mpLenis.scrollTo(target, { offset: -margin, immediate: true, force: true });
    } else target.scrollIntoView({ block: "start", behavior: "instant" });
  };

  const ro = new ResizeObserver(jump);
  const events = ["wheel", "touchstart", "pointerdown", "keydown"];
  const stop = () => {
    ro.disconnect();
    events.forEach((ev) => window.removeEventListener(ev, stop));
  };
  events.forEach((ev) => window.addEventListener(ev, stop, { passive: true }));
  ro.observe(document.body);
  setTimeout(stop, 4000);
}
