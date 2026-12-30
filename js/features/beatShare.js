// beatShare.js — "Guardá tu groove": el beat entero viaja en el link (después del #), sin base de datos.
// Formato: #g=house&b=124&p=kick:8888,clap:0808  (16 pasos por fila = 4 cifras hexadecimales)

import { track, visitSource } from "../core/analytics.js";

const STEPS = 16;

export function encodeBeat({ genre, bpm, pattern }) {
  const rows = [...pattern].filter(([, s]) => s.some(Boolean))
    .map(([id, s]) => `${id}:${parseInt(s.map((on) => (on ? 1 : 0)).join(""), 2).toString(16).padStart(4, "0")}`);
  return `#g=${encodeURIComponent(genre)}&b=${bpm}&p=${rows.join(",")}`;
}

// El link lo puede escribir cualquiera: se acepta solo lo que tiene la forma exacta.
export function decodeBeat(hash) {
  const q = new URLSearchParams(String(hash || "").replace(/^#/, ""));
  const genre = q.get("g") || "";
  const bpm = Number(q.get("b"));
  if (!/^[\w-]{1,40}$/.test(genre)) return null;
  const pattern = new Map();
  for (const part of (q.get("p") || "").split(",").slice(0, 16)) {
    const m = /^([\w-]{1,20}):([0-9a-f]{4})$/i.exec(part);
    if (m) pattern.set(m[1], [...parseInt(m[2], 16).toString(2).padStart(STEPS, "0")].map((c) => c === "1"));
  }
  return pattern.size ? { genre, bpm: Number.isFinite(bpm) && bpm > 0 ? bpm : null, pattern } : null;
}

// Diálogo de guardado: link + pase al Lab + mail opcional.
export function initBeatSave({ getBeat }) {
  const $ = (s) => document.querySelector(s);
  const dlg = $("[data-save-sheet]");
  const input = $("[data-save-link]");
  const note = $("[data-save-note]");
  const share = $("[data-save-share]");
  const form = $("[data-beat-fan]");
  const fanNote = $("[data-beat-fan-note]");
  share.hidden = !navigator.share;

  $("[data-save]").addEventListener("click", () => {
    const beat = getBeat();
    const empty = !beat || ![...beat.pattern.values()].some((s) => s.some(Boolean));
    $("[data-save-empty]").hidden = !empty;
    $("[data-save-full]").hidden = empty;
    if (!empty) {
      track("beat-guardar");
      const hash = encodeBeat(beat);
      history.replaceState(null, "", hash); // recargar o guardar en favoritos también lo conserva
      input.value = location.origin + location.pathname + hash;
      note.textContent = "Todo tu groove está en este link. Guardalo: es la única copia.";
    }
    dlg.showModal();
  });

  $("[data-save-copy]").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      note.textContent = "Copiado. Pegalo donde lo vayas a encontrar.";
    } catch {
      input.focus();
      input.select();
      note.textContent = "Mantené apretado el link para copiarlo.";
    }
  });
  share.addEventListener("click", () => {
    navigator.share({ title: "Mi groove en Frequency Beat", url: input.value }).catch(() => {});
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-save-close]")) dlg.close();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = form.email.value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      fanNote.textContent = "Revisá el mail.";
      return form.email.focus();
    }
    const btn = form.querySelector("button");
    btn.disabled = true;
    fanNote.textContent = "Anotando…";
    try {
      const res = await fetch(`${window.MP_SUPABASE.url}/functions/v1/fans-subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, website: form.website.value, source: "beat", music: true, lang: "es", origin: visitSource() }),
      });
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      fanNote.textContent = "Revisá tu mail y tocá el link para confirmar. Si no lo ves, mirá en spam.";
    } catch {
      fanNote.textContent = "No se pudo anotar. Probá de nuevo.";
    } finally {
      btn.disabled = false;
    }
  });
}
