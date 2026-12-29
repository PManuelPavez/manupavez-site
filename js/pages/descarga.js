// descarga.js — /descarga.html?orden=<pedido>: archivos de la música comprada.
// El servidor (music-delivery) revisa el pago cada vez que se pide un archivo.

const root = document.querySelector("[data-download]");
const order = new URLSearchParams(location.search).get("orden") || "";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const size = (b) => `${(b / 1048576).toLocaleString("es-AR", { maximumFractionDigits: 1 })} MB`;
const MAIL = `<a href="mailto:manupavez22@gmail.com?subject=${encodeURIComponent("Mi descarga")}">manupavez22@gmail.com</a>`;
const RETRY_MS = 10000;
let tries = 0;

async function call(body) {
  const res = await fetch(`${window.MP_SUPABASE.url}/functions/v1/music-delivery`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order, ...body }),
  });
  return res.json();
}
const show = (title, text) => { root.innerHTML = `<h1>${title}</h1><p>${text}</p>`; };

function showFiles(d) {
  if (!d.files.length) { show(esc(d.name), `Tu pago está confirmado, pero todavía faltan los archivos. Escribime a ${MAIL} y te los mando.`); return; }
  root.innerHTML = `<h1>${esc(d.name)}</h1>
    <p>Gracias por comprarlo. Guardá los archivos en un lugar seguro: este link es solo para vos.</p>
    <ul class="mu-files">${d.files.map((f) => `<li><span><strong>${esc(f.name)}</strong><small>${size(f.size_bytes)}</small></span>
      <button type="button" class="mp-btn primary" data-file="${esc(f.id)}" aria-label="Descargar ${esc(f.name)}">DESCARGAR</button></li>`).join("")}</ul>
    <p class="mu-note" data-note role="status"></p>`;
}

async function open() {
  if (!order) { show("Falta el link de tu compra", `Abrí el link que te llegó por mail. Si no lo encontrás, escribime a ${MAIL}.`); return; }
  const d = await call({ action: "open" });
  if (d.state === "paid") { showFiles(d); return; }
  if (d.state === "pending") {
    show("Esperando la confirmación del pago", "Con tarjeta suele tardar unos segundos. Por transferencia, cuando la vea confirmo tu pedido. Igual te llega el link por mail, así que podés cerrar esta página.");
    if (++tries < 18) setTimeout(() => open().catch(() => {}), RETRY_MS); // unos 3 minutos
    return;
  }
  if (d.state === "refunded") { show("Este pedido se devolvió", `Por eso la descarga ya no está disponible. Si creés que es un error, escribime a ${MAIL}.`); return; }
  if (d.state === "closed") { show("Este pedido no se completó", `No quedó ningún pago registrado. <a href="lowtide.html">Volvé a Lowtide</a> para comprarlo de nuevo.`); return; }
  if (d.state !== "not_found") throw new Error(d.error || "respuesta inesperada");
  show("No encontré esa compra", `Revisá que el link esté completo, tal como te llegó por mail. Si sigue sin andar, escribime a ${MAIL}.`);
}

root.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-file]");
  if (!btn) return;
  const note = root.querySelector("[data-note]");
  btn.disabled = true;
  note.textContent = "Preparando la descarga…";
  try {
    const d = await call({ action: "file", file: btn.dataset.file });
    if (d.url?.startsWith(`${window.MP_SUPABASE.url}/storage/`)) {
      note.textContent = "Descarga iniciada.";
      location.href = d.url;
    } else if (d.error === "download_limit") note.innerHTML = `Este link llegó al máximo de descargas. Escribime a ${MAIL} y te lo renuevo.`;
    else if (d.state) await open(); // el pedido cambió de estado
    else note.innerHTML = `No se pudo descargar. Probá de nuevo o escribime a ${MAIL}.`;
  } catch {
    note.textContent = "Sin conexión. Revisá tu internet y probá de nuevo.";
  } finally {
    btn.disabled = false;
  }
});

open().catch((err) => {
  console.error("[descarga]", err);
  show("No se pudo abrir tu compra", `Recargá la página para probar de nuevo. Si sigue igual, escribime a ${MAIL}.`);
});
