// js/core/i18n.js
// Idioma de la página según <html lang>: "en" en /en/*, "es" en el resto.
// Los textos fijos viven en cada HTML (index.html / en/index.html); acá solo
// los strings que arma el JS (fechas, mensajes de error, labels dinámicos).

export const lang = (document.documentElement.lang || "es").toLowerCase().startsWith("en") ? "en" : "es";
export const locale = lang === "en" ? "en-US" : "es-AR";

// Raíz del sitio, calculada desde este archivo (js/core/ → ../../).
// Así "data/music.json" resuelve igual desde /index.html que desde /en/index.html.
const ROOT = new URL("../../", import.meta.url);
export const siteUrl = (path) => new URL(path, ROOT).href;

const STRINGS = {
  es: {
    listenOnSpotifyAria: (title) => `Escuchar ${title}`,
    listenOnSpotify: "Escuchar en Spotify",
    coverAlt: (title) => `Portada — ${title}`,
    player: "Reproductor",
    playerPrev: "Lanzamiento anterior",
    playerNext: "Lanzamiento siguiente",
    playerClose: "Cerrar el reproductor",
    playerLoading: (title) => `Cargando ${title}…`,
    watchHere: "VER EL SET",
    close: "Cerrar",
    watchOnYouTube: "Ver en YouTube",
    listen: "Escuchar",
    comingSoon: "Próximamente",
    pastShow: "Finalizado",
    pastTitle: "Fechas pasadas",
    buyTicket: "COMPRAR TICKET",
    flyerAlt: (lugar) => `Flyer — ${lugar}`,
    warmup: (h) => `Warm up, ${h} ${h === 1 ? "hora" : "horas"}`,
    noShows: "Pronto nuevas fechas. Seguime para no perderte ninguna.",
    showsError: "No se pudieron cargar las fechas por ahora.",
    igPostTitle: "Publicación de Instagram",
    viewPhoto: (n) => `Ver foto ${n}`,
    form: {
      name: "Decime tu nombre.",
      email: "Necesito un mail para responderte.",
      emailInvalid: "Ese mail no parece válido.",
      type: "Elegí un tipo de evento.",
      message: "Contame un poco del evento.",
      place: "Decime la ciudad y el lugar.",
      dateLabel: "Fecha",
      placeLabel: "Lugar",
      waHello: (name) => `Hola Manu! ${name ? `Soy ${name}. ` : ""}Te escribo por una fecha de booking.`,
      checkFields: "Revisá los campos marcados.",
      sending: "Enviando…",
      fallback: "No pude enviar automático. Te abro el mail como plan B.",
      sent: "¡Enviado! Te respondo a la brevedad.",
    },
  },
  en: {
    listenOnSpotifyAria: (title) => `Listen to ${title}`,
    listenOnSpotify: "Listen on Spotify",
    coverAlt: (title) => `Artwork — ${title}`,
    player: "Player",
    playerPrev: "Previous release",
    playerNext: "Next release",
    playerClose: "Close the player",
    playerLoading: (title) => `Loading ${title}…`,
    watchHere: "WATCH THE SET",
    close: "Close",
    watchOnYouTube: "Watch on YouTube",
    listen: "Listen",
    comingSoon: "Coming soon",
    pastShow: "Past",
    pastTitle: "Past dates",
    buyTicket: "BUY TICKET",
    flyerAlt: (lugar) => `Flyer — ${lugar}`,
    warmup: (h) => `Warm-up, ${h} ${h === 1 ? "hour" : "hours"}`,
    noShows: "New dates coming soon. Follow along so you don't miss any.",
    showsError: "Couldn't load the dates right now.",
    igPostTitle: "Instagram post",
    viewPhoto: (n) => `View photo ${n}`,
    form: {
      name: "Please tell me your name.",
      email: "I need an email to reply to you.",
      emailInvalid: "That email doesn't look valid.",
      type: "Pick an event type.",
      message: "Tell me a bit about the event.",
      place: "Tell me the city and venue.",
      dateLabel: "Date",
      placeLabel: "Venue",
      waHello: (name) => `Hi Manu! ${name ? `This is ${name}. ` : ""}I'm reaching out about a booking date.`,
      checkFields: "Please check the highlighted fields.",
      sending: "Sending…",
      fallback: "Couldn't send automatically. Opening your email app as plan B.",
      sent: "Sent! I'll get back to you soon.",
    },
  },
};

export const t = STRINGS[lang];
