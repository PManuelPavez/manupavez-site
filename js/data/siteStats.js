// siteStats.js — Los números de la home ("Manu Pavez en números" y la franja de booking).
//
// Mixto:
//  · Lo que se actualiza solo (todos los días, workflow sync-music):
//      Spotify → seguidores (data/music.json)
//      YouTube → suscriptores y vistas del canal (data/youtube.json)
//  · Lo que Manu carga en el panel (admin.html → "Números de la home", tabla site_stats):
//      año de inicio, Instagram, SoundCloud, reproducciones de Spotify y otras, oyentes, sellos
//
// Lo usa la home (counters.js) y el panel (para mostrar cómo queda cada total).
import { siteUrl } from "../core/i18n.js";

export async function loadStatsSources(supabase) {
  const [row, music, youtube] = await Promise.all([
    supabase
      ? supabase.from("site_stats").select("*").eq("id", 1).maybeSingle().then(({ data }) => data, () => null)
      : null,
    fetchJson("data/music.json"),
    fetchJson("data/youtube.json"),
  ]);
  return { row, auto: autoParts(music, youtube) };
}

// Lo automático, ya separado por plataforma
export function autoParts(music, youtube) {
  return {
    spotifyFollowers: Number(music?.artist?.followers) || 0,
    youtubeSubscribers: Number(youtube?.channel_subscribers) || 0,
    youtubeViews: Number(youtube?.channel_views) || 0,
  };
}

// Totales que muestra la web. Devuelve null en lo que no se puede calcular
// (ej. si no cargó la tabla): ahí la página deja su número de respaldo.
export function computeStats(row, auto, now = new Date()) {
  if (!row) return { years: null, followers: null, plays: null, listeners: null, labels: null };
  const n = (v) => Number(v) || 0;
  // Si falta un dato automático (ej. el bot todavía no lo leyó), no mostramos un total
  // más bajo de lo real: devolvemos null y queda el respaldo del HTML.
  const hasFollowers = auto.spotifyFollowers > 0 && auto.youtubeSubscribers > 0;
  return {
    years: row.start_year ? Math.max(0, now.getFullYear() - n(row.start_year)) : null,
    followers: hasFollowers
      ? n(row.instagram_followers) + n(row.soundcloud_followers) + auto.spotifyFollowers + auto.youtubeSubscribers
      : null,
    plays: auto.youtubeViews > 0 ? n(row.other_plays) + auto.youtubeViews : null,
    listeners: n(row.yearly_listeners) || null,
    labels: n(row.intl_labels) || null,
  };
}

async function fetchJson(path) {
  try {
    const res = await fetch(siteUrl(path), { cache: "no-cache" });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
