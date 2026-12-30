-- Alta de fans desde la web con confirmación por mail (doble alta).
--
-- · fan_pending: quien dejó su mail pero todavía no tocó el link. No cuenta como fan ni recibe envíos.
-- · fan_request: decide si corresponde mandar el mail de confirmación. Topes: uno cada 10 minutos y 3 por
--   semana por dirección (nadie puede usar el formulario para molestar a otro) y 30 por día en total
--   (cuida los 100 mails diarios de Resend).
-- · fan_confirm: la llama confirmar.html con el token del mail. Vale 7 días. Repetir el clic no cambia nada.
-- Las altas de entradas siguen directas por fan_upsert (tickets-checkout).

create table public.fan_pending (
  email text primary key check (length(email) between 3 and 200),
  city text,
  source text not null check (source in ('web', 'beat')),
  wants_music boolean not null default false,
  lang text not null default 'es' check (lang in ('es', 'en')),
  token uuid not null default gen_random_uuid() unique,
  sends int not null default 1,
  first_sent_at timestamptz not null default now(),
  last_sent_at timestamptz not null default now(),
  confirmed_at timestamptz
);
alter table public.fan_pending enable row level security;
revoke all on public.fan_pending from anon, authenticated;
grant all on public.fan_pending to service_role;

-- Devuelve el token si hay que mandar el mail; null si no (ya es fan, o llegó a un tope).
create function public.fan_request(p_email text, p_city text, p_source text, p_wants_music boolean, p_lang text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(p_email));
  v_row public.fan_pending;
  v_token uuid;
begin
  -- De a uno: dos pedidos a la vez no se saltean los topes
  perform pg_advisory_xact_lock(hashtext('fan_request'));

  delete from public.fan_pending where last_sent_at < now() - interval '30 days';

  if exists (select 1 from public.fans where email = v_email and unsubscribed_at is null
             and (wants_music or not coalesce(p_wants_music, false))) then
    return null;
  end if;

  select * into v_row from public.fan_pending where email = v_email;
  if v_row.email is not null then
    if v_row.last_sent_at > now() - interval '10 minutes' then return null; end if;
    if v_row.sends >= 3 and v_row.first_sent_at > now() - interval '7 days' then return null; end if;
  end if;
  if (select count(*) from public.fan_pending where last_sent_at > now() - interval '24 hours') >= 30 then
    raise warning 'fan_request: tope diario de confirmaciones';
    return null;
  end if;

  insert into public.fan_pending as p (email, city, source, wants_music, lang)
  values (v_email, nullif(trim(p_city), ''), p_source, coalesce(p_wants_music, false), coalesce(p_lang, 'es'))
  on conflict (email) do update set
    city = coalesce(excluded.city, p.city),
    source = excluded.source,
    wants_music = excluded.wants_music,
    lang = excluded.lang,
    -- Mientras no confirme se conserva el token: sirve cualquiera de los mails que recibió
    token = case when p.confirmed_at is null and p.last_sent_at > now() - interval '7 days' then p.token else gen_random_uuid() end,
    sends = case when p.first_sent_at > now() - interval '7 days' then p.sends + 1 else 1 end,
    first_sent_at = case when p.first_sent_at > now() - interval '7 days' then p.first_sent_at else now() end,
    last_sent_at = now(),
    confirmed_at = null
  returning token into v_token;
  return v_token;
end;
$$;
revoke all on function public.fan_request(text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.fan_request(text, text, text, boolean, text) to service_role;

-- 'ok' = quedó anotado ahora · 'already' = ya había confirmado · 'expired' = link vencido o inexistente
create function public.fan_confirm(p_token uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.fan_pending;
begin
  select * into v_row from public.fan_pending where token = p_token for update;
  if v_row.email is null then return 'expired'; end if;
  if v_row.confirmed_at is not null then return 'already'; end if;
  if v_row.last_sent_at < now() - interval '7 days' then return 'expired'; end if;
  perform public.fan_upsert(v_row.email, null, null, v_row.city, v_row.source, null, v_row.wants_music, v_row.lang);
  update public.fan_pending set confirmed_at = now() where email = v_row.email;
  return 'ok';
end;
$$;
revoke all on function public.fan_confirm(uuid) from public;
grant execute on function public.fan_confirm(uuid) to anon, authenticated;
