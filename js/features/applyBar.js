// Botón fijo "QUIERO MI LUGAR" (solo celular, /clinicas). Es un link directo a la compra:
// se esconde mientras la portada, los planes o la consulta (que ya tienen su botón) están a la vista.
export function initApplyBar() {
  const bar = document.querySelector("[data-apply-bar]");
  const zones = [".lab-hero-section", "#paquetes", "#reservar"].map((s) => document.querySelector(s)).filter(Boolean);
  if (!bar || !zones.length || !("IntersectionObserver" in window)) return;

  const visible = new Set([zones[0]]);
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => (e.isIntersecting ? visible.add(e.target) : visible.delete(e.target)));
    const show = visible.size === 0;
    bar.hidden = false;
    bar.classList.toggle("is-on", show);
    bar.setAttribute("aria-hidden", String(!show));
    bar.tabIndex = show ? 0 : -1;
    document.body.classList.toggle("has-apply-bar", show);
  }, { threshold: 0.05 });
  zones.forEach((z) => io.observe(z));
}
