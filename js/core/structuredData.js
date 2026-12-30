// structuredData.js — Datos para buscadores (schema.org) que cambian solos: fechas y planes.
// La ficha del artista está escrita en el <head> de la home y la bio; acá se la referencia por @id.
const SITE = "https://manupavez.com/";
export const ARTIST = { "@type": "MusicGroup", "@id": `${SITE}#artista`, name: "Manu Pavez", url: SITE };

export function addStructuredData(key, data) {
  let el = document.querySelector(`script[data-schema="${key}"]`);
  if (!el) {
    el = document.createElement("script");
    el.type = "application/ld+json";
    el.dataset.schema = key;
    document.head.append(el);
  }
  el.textContent = JSON.stringify({ "@context": "https://schema.org", ...data });
}

const absolute = (url) => new URL(url, SITE).href;

// "22:00-01:00" → la fecha con la hora de inicio de Argentina; sin horario queda solo el día.
const startsAt = (iso, range) => {
  const m = String(range ?? "").match(/^(\d{2}:\d{2})-/);
  return m ? `${iso}T${m[1]}:00-03:00` : iso;
};

// Próximas fechas de eventos.json. `iso` = "YYYY-MM-DD".
export function eventSchema(ev, iso) {
  const [city, region] = String(ev.ciudad || "").split(",").map((s) => s.trim());
  return {
    "@type": "MusicEvent",
    name: `Manu Pavez — ${ev.lugar}`,
    startDate: startsAt(iso, ev.horario),
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: {
      "@type": "Place",
      name: ev.lugar,
      address: { "@type": "PostalAddress", addressCountry: "AR", ...(ev.direccion && { streetAddress: ev.direccion }), ...(city && { addressLocality: city }), ...(region && { addressRegion: region }) },
    },
    performer: ARTIST,
    ...(ev.flyer && { image: absolute(ev.flyer) }),
    ...(ev.tickets && { url: absolute(ev.tickets), offers: { "@type": "Offer", url: absolute(ev.tickets), availability: "https://schema.org/InStock" } }),
  };
}

// Un plan del Lab (fila de products)
export function planSchema(p, soldOut) {
  return {
    "@type": "Offer",
    name: p.name,
    ...(p.description && { description: p.description }),
    url: `${SITE}clinicas.html`,
    price: Number(p.price_usd),
    priceCurrency: "USD",
    availability: `https://schema.org/${soldOut ? "SoldOut" : "InStock"}`,
  };
}
