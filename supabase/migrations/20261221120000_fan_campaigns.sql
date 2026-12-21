-- Mails a fans desde el panel + altas desde Frequency Beat.
--
-- · fans.wants_music: aceptó música nueva además de fechas. Los fans anteriores aceptaron
--   "próximas fechas", así que quedan en false y solo reciben mails de fechas.
-- · fans.lang: idioma de la página donde se anotó (los anteriores, español). Cada mail sale en un
--   idioma y llega solo a los fans de ese idioma.
-- · fan_campaigns: cada mail (texto tal cual salió). fan_sends: a quién salió.
--   La clave (campaign_id, fan_id) impide mandarle dos veces el mismo mail a alguien.
-- Escribe solo la Edge Function fans-broadcast (service_role); el panel lee.

alter table public.fans add column if not exists wants_music boolean not null default false;
alter table public.fans add column if not exists lang text not null default 'es' check (lang in ('es', 'en'));

alter table public.fans drop constraint fans_source_check;
alter table public.fans add constraint fans_source_check
  check (source in ('tickets', 'waitlist', 'web', 'beat'));

-- Mismo alta de antes + p_wants_music y p_lang (opcionales: las llamadas actuales siguen andando)
drop function public.fan_upsert(text, text, text, text, text, text);
create function public.fan_upsert(
  p_email text, p_name text, p_phone text, p_city text, p_source text, p_event_slug text,
  p_wants_music boolean default false, p_lang text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.fans (email, name, phone, city, source, event_slug, wants_music, lang)
  values (lower(trim(p_email)), nullif(trim(p_name), ''), nullif(trim(p_phone), ''), nullif(trim(p_city), ''), p_source, p_event_slug, coalesce(p_wants_music, false), coalesce(p_lang, 'es'))
  on conflict (email) do update set
    name = coalesce(excluded.name, public.fans.name),
    phone = coalesce(excluded.phone, public.fans.phone),
    city = coalesce(excluded.city, public.fans.city),
    -- Si se había dado de baja, vale solo lo que acepta ahora
    wants_music = excluded.wants_music or (public.fans.wants_music and public.fans.unsubscribed_at is null),
    lang = coalesce(p_lang, public.fans.lang), -- sin idioma (entradas) no pisa el que ya tenía
    consent_at = now(),
    unsubscribed_at = null,
    updated_at = now();
$$;
revoke all on function public.fan_upsert(text, text, text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.fan_upsert(text, text, text, text, text, text, boolean, text) to service_role;

create table public.fan_campaigns (
  id uuid primary key,
  kind text not null check (kind in ('fecha', 'musica')),
  lang text not null check (lang in ('es', 'en')),
  subject text not null check (length(subject) between 1 and 150),
  body text not null check (length(body) between 1 and 5000),
  cta_label text,
  cta_url text check (cta_url is null or cta_url ~ '^https://'),
  created_at timestamptz not null default now()
);

-- sending: reservado (si queda así, no se sabe si salió: NO se reintenta) · sent · failed (se puede reintentar)
create table public.fan_sends (
  campaign_id uuid not null references public.fan_campaigns (id) on delete cascade,
  fan_id uuid not null references public.fans (id) on delete cascade,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  error text,
  updated_at timestamptz not null default now(),
  primary key (campaign_id, fan_id)
);
create index fan_sends_fan_idx on public.fan_sends (fan_id);

alter table public.fan_campaigns enable row level security;
alter table public.fan_sends enable row level security;
revoke all on public.fan_campaigns, public.fan_sends from anon, authenticated;
create policy fan_campaigns_admin_read on public.fan_campaigns for select to authenticated using (public.is_admin());
create policy fan_sends_admin_read on public.fan_sends for select to authenticated using (public.is_admin());
grant select on public.fan_campaigns, public.fan_sends to authenticated;
grant all on public.fan_campaigns, public.fan_sends to service_role;

-- Reserva a quién le falta este mail (hasta p_limit). Atómico: dos clics no duplican.
create function public.fan_campaign_claim(p_campaign uuid, p_limit int)
returns table (fan_id uuid, email text, name text, unsub_token uuid)
language sql
security definer
set search_path = ''
as $$
  with c as (select id, kind, lang from public.fan_campaigns where id = p_campaign),
  pick as (
    select f.id from public.fans f cross join c
    left join public.fan_sends s on s.campaign_id = c.id and s.fan_id = f.id
    where f.unsubscribed_at is null
      and f.lang = c.lang
      and (c.kind = 'fecha' or f.wants_music)
      and (s.fan_id is null or s.status = 'failed')
    order by f.created_at
    limit p_limit
  ),
  claimed as (
    insert into public.fan_sends as fs (campaign_id, fan_id)
    select p_campaign, id from pick
    on conflict (campaign_id, fan_id) do update set status = 'sending', error = null, updated_at = now()
      where fs.status = 'failed'
    returning fs.fan_id
  )
  select f.id, f.email, f.name, f.unsub_token from claimed join public.fans f on f.id = claimed.fan_id;
$$;
revoke all on function public.fan_campaign_claim(uuid, int) from public, anon, authenticated;
grant execute on function public.fan_campaign_claim(uuid, int) to service_role;
