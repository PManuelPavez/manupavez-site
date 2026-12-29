-- Seguidores de Spotify: pasan a cargarse a mano en el panel ("Números de la home").
-- La API de Spotify responde 403 desde el 23/11/2026 y el número había quedado quieto en 601.
alter table public.site_stats
  add column if not exists spotify_followers integer not null default 0 check (spotify_followers >= 0);
grant update (spotify_followers) on public.site_stats to authenticated;
update public.site_stats set spotify_followers = 601 where id = 1 and spotify_followers = 0;
