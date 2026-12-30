// dateMail.js — Arma el mail de la próxima fecha a partir de eventos.json (panel → Fans → Escribirles).
// Sin DOM ni red: recibe la lista y devuelve el borrador, o null si no hay ninguna próxima.
// Campos opcionales de cada evento: warmup_horas, horario ("22:00-01:00"), sigue, direccion.

const LOCALE = { es: "es-AR", en: "en-US" };

function day(value) {
  const m = String(value ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

// "22:00-01:00" → "de 22 a 1" / "from 10 PM to 1 AM"
function hours(range, lang) {
  const m = String(range ?? "").match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  if (!m) return "";
  const one = (h, min) => {
    const mins = min === "00" ? "" : `:${min}`;
    return lang === "en" ? `${+h % 12 || 12}${mins} ${+h < 12 ? "AM" : "PM"}` : `${+h}${mins}`;
  };
  const [a, b] = [one(m[1], m[2]), one(m[3], m[4])];
  return lang === "en" ? `from ${a} to ${b}` : `de ${a} a ${b}`;
}

export function nextDateMail(events, lang = "es", now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [next] = (Array.isArray(events) ? events : [])
    .map((ev) => ({ ev, date: day(ev.fecha) }))
    .filter(({ ev, date }) => date && date >= today && ev.lugar)
    .sort((a, b) => a.date - b.date);
  if (!next) return null;

  const { ev, date } = next;
  const en = lang === "en";
  const days = Math.round((date - today) / 864e5);
  const city = String(ev.ciudad || "").split(",")[0].trim();
  const place = city || ev.lugar;
  const weekday = date.toLocaleDateString(LOCALE[lang], { weekday: "long" });
  const dayMonth = date.toLocaleDateString(LOCALE[lang], { day: "numeric", month: "long" });
  const h = Number(ev.warmup_horas) || 0;
  const time = hours(ev.horario, lang);

  const when = en
    ? (days === 0 ? "Tonight" : days < 7 ? `This ${weekday}` : `On ${dayMonth}`)
    : (days === 0 ? "Esta noche" : days < 7 ? `Este ${weekday}` : `El ${dayMonth}`);
  const whenLong = days > 0 && days < 7 ? `${when}${en ? "," : ""} ${dayMonth}${en ? "," : ""}` : when;

  const set = en
    ? (h ? `I'm playing the warm-up: ${h} ${h === 1 ? "hour" : "hours"}${time ? `, ${time}` : ""}.` : time ? `I play ${time}.` : "")
    : (h ? `Hago el warm up: ${h} ${h === 1 ? "hora" : "horas"}${time ? `, ${time}` : ""}.` : time ? `Toco ${time}.` : "");
  const after = ev.sigue ? (en ? `${ev.sigue} plays after me.` : `Después sigue ${ev.sigue}.`) : "";

  return {
    kind: "fecha",
    subject: en ? `${when} I'm playing in ${place}` : `${when} toco en ${place}`,
    body: [
      en
        ? `${whenLong} I'm playing at ${ev.lugar}${city ? `, in ${city}` : ""}.`
        : `${whenLong} toco en ${ev.lugar}${city ? `, en ${city}` : ""}.`,
      [set, after].filter(Boolean).join(" "),
      [ev.lugar, ev.direccion, city].filter(Boolean).join(", "),
    ].filter(Boolean).join("\n\n"),
    cta_label: ev.tickets ? (en ? "Buy ticket" : "Comprar entrada") : "",
    cta_url: ev.tickets ? new URL(ev.tickets, "https://manupavez.com/").href : "",
  };
}
