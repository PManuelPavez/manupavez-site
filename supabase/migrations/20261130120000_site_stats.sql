-- Números de la home ("Manu Pavez en números" y la franja de booking).
-- Mixto: lo que se puede automatizar lo suma la web sola (Spotify y YouTube, desde
-- data/music.json y data/youtube.json); lo que no, Manu lo carga en el panel (admin.html).
--
--   Años en cabina      = año actual − start_year
--   Seguidores totales  = instagram + soundcloud + Spotify (auto) + YouTube (auto)
--   Reproducciones      = other_plays (Spotify y demás) + vistas del canal de YouTube (auto)
--   Oyentes anuales     = yearly_listeners
--   Sellos internac.    = intl_labels
--
-- Una sola fila (id = 1). Lectura pública (son números que ya muestra la web);
-- solo el admin la modifica.

create table public.site_stats (
  id smallint primary key default 1 check (id = 1),
  start_year smallint not null default 2019 check (start_year between 2000 and 2100),
  instagram_followers integer not null default 0 check (instagram_followers >= 0),
  soundcloud_followers integer not null default 0 check (soundcloud_followers >= 0),
  other_plays integer not null default 0 check (other_plays >= 0),
  yearly_listeners integer not null default 0 check (yearly_listeners >= 0),
  intl_labels smallint not null default 0 check (intl_labels >= 0),
  updated_at timestamptz not null default now()
);

alter table public.site_stats enable row level security;
revoke all on public.site_stats from anon, authenticated;

create policy site_stats_read on public.site_stats
  for select to anon, authenticated using (true);
create policy site_stats_admin on public.site_stats
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

grant select on public.site_stats to anon, authenticated;
grant update (start_year, instagram_followers, soundcloud_followers, other_plays,
              yearly_listeners, intl_labels, updated_at) on public.site_stats to authenticated;

-- Valores iniciales: mantienen los totales que ya mostraba la web (3.521 seguidores,
-- 492.000 reproducciones) restando lo que ahora se suma solo (Spotify 597, YouTube 846
-- suscriptores y 31.715 vistas al 30/11/2026). Instagram y SoundCloud: revisar en el panel.
insert into public.site_stats (id, start_year, instagram_followers, soundcloud_followers,
                               other_plays, yearly_listeners, intl_labels)
values (1, 2019, 2078, 0, 460285, 25000, 6);
