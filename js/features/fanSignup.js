// Lista de fans: fechas y música nueva. Alta vía Edge Function fans-subscribe, que manda un mail para confirmar.
// El alta se cuenta recién en confirmar.html.
import { lang } from "../core/i18n.js";
import { visitSource } from "../core/analytics.js";

const TXT = {
  es: { invalid: "Revisá el mail.", sending: "Anotando…", ok: "Revisá tu mail y tocá el link para confirmar. Si no lo ves, mirá en spam.", error: "No se pudo anotar. Probá de nuevo." },
  en: { invalid: "Please check your email.", sending: "Saving…", ok: "Check your email and tap the link to confirm. If you can't find it, look in spam.", error: "Couldn't save it. Please try again." },
}[lang];

export function initFanSignup() {
  document.querySelectorAll("[data-fan-signup]").forEach((form) => {
    if (form.dataset.bound === "1") return;
    form.dataset.bound = "1";
    const note = form.querySelector("[data-fan-note]");
    const btn = form.querySelector('button[type="submit"]');

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = form.email.value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        note.textContent = TXT.invalid;
        form.email.focus();
        return;
      }
      const url = window.MP_SUPABASE?.url;
      if (!url) { note.textContent = TXT.error; return; }
      btn.disabled = true;
      note.textContent = TXT.sending;
      try {
        const res = await fetch(`${url}/functions/v1/fans-subscribe`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, city: form.city.value.trim(), website: form.website.value, music: true, lang, origin: visitSource() }),
        });
        if (!res.ok) throw new Error(String(res.status));
        form.reset();
        note.textContent = TXT.ok;
        form.classList.add("is-done");
      } catch {
        note.textContent = TXT.error;
      } finally {
        btn.disabled = false;
      }
    });
  });
}
