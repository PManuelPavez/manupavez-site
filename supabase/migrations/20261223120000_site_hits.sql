-- Contador de visitas propio (reemplaza la idea de GoatCounter): se ve en el panel → Visitas.
--
-- Solo totales por día: nada de IP, mail, ni identificador de persona. La web llama a site_hit()
-- y el panel lee con admin_site_traffic(). Páginas, clics y orígenes salen de listas fijas:
-- lo que no está en la lista se ignora, así nadie puede llenar la tabla de basura.
--   kind: visit = llegada desde afuera · page = página vista · event = clic o envío importante
--   source: de dónde llegó esa visita (se arrastra a las páginas y clics siguientes)
-- Para sumar un clic nuevo: agregarlo acá (site_hit) y en js/core/analytics.js.

create table public.site_hits (
  day date not null,
  kind text not null check (kind in ('visit', 'page', 'event')),
  name text not null,
  source text not null,
  mobile boolean not null,
  hits bigint not null default 1,
  primary key (day, kind, name, source, mobile)
);
alter table public.site_hits enable row level security;
revoke all on public.site_hits from anon, authenticated;
create policy site_hits_admin_read on public.site_hits
  for select to authenticated using (public.is_admin());
grant select on public.site_hits to authenticated;

create function public.site_hit(p_kind text, p_name text, p_source text, p_mobile boolean, p_new boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_source text := case when p_source = any (array[
    'directo', 'instagram', 'google', 'facebook', 'whatsapp', 'youtube', 'spotify', 'soundcloud', 'tiktok', 'mail'
  ]) then p_source else 'otros' end;
begin
  if p_kind = 'page' and p_name = any (array[
    'home', 'clinicas', 'aplicar', 'shop', 'beat', 'bio', 'booking', 'presskit', 'pergamino',
    'home-en', 'bio-en', 'booking-en', 'presskit-en'
  ]) then
    null;
  elsif p_kind = 'event' and p_name = any (array[
    'lab-quiero-lugar', 'lab-aplicacion-clinicas', 'lab-aplicacion-aplicar', 'shop-checkout', 'shop-pago',
    'booking-pedir-fecha', 'booking-calendario-dia', 'booking-enviado', 'whatsapp', 'presskit-descarga',
    'beat-play', 'beat-guardar', 'beat-al-lab', 'fans-alta', 'spotify', 'youtube', 'soundcloud', 'instagram'
  ]) then
    null;
  else
    return;
  end if;

  insert into public.site_hits as h (day, kind, name, source, mobile)
  select v_day, k, p_name, v_source, coalesce(p_mobile, false)
  from unnest(case when p_kind = 'page' and p_new then array['page', 'visit'] else array[p_kind] end) k
  order by k
  on conflict (day, kind, name, source, mobile) do update set hits = h.hits + 1;
end;
$$;
revoke all on function public.site_hit(text, text, text, boolean, boolean) from public;
grant execute on function public.site_hit(text, text, text, boolean, boolean) to anon, authenticated;

-- Resumen para el panel. Corre con los permisos de quien llama: si no es admin, RLS devuelve todo en cero.
create function public.admin_site_traffic(p_days integer default 30)
returns json
language sql
stable
set search_path = ''
as $$
  with p as (
    select (now() at time zone 'America/Argentina/Buenos_Aires')::date as today,
           least(greatest(coalesce(p_days, 30), 1), 365) as n
  ),
  cur as (select h.* from public.site_hits h, p where h.day > p.today - p.n and h.day <= p.today),
  prev as (select h.* from public.site_hits h, p where h.day > p.today - 2 * p.n and h.day <= p.today - p.n)
  select json_build_object(
    'days', (select n from p),
    'since', (select min(day) from public.site_hits),
    'visits', (select coalesce(sum(hits), 0) from cur where kind = 'visit'),
    'visits_prev', (select coalesce(sum(hits), 0) from prev where kind = 'visit'),
    'visits_mobile', (select coalesce(sum(hits), 0) from cur where kind = 'visit' and mobile),
    'by_day', (select coalesce(json_agg(json_build_object('day', d::date, 'visits', coalesce(v.hits, 0)) order by d), '[]')
      from p, generate_series(p.today - p.n + 1, p.today, interval '1 day') d
      left join (select day, sum(hits) as hits from cur where kind = 'visit' group by day) v on v.day = d::date),
    'pages', (select coalesce(json_object_agg(name, hits), '{}') from (select name, sum(hits) as hits from cur where kind = 'page' group by name) x),
    'events', (select coalesce(json_object_agg(name, hits), '{}') from (select name, sum(hits) as hits from cur where kind = 'event' group by name) x),
    'sources', (select coalesce(json_agg(x order by x.visits desc, x.source), '[]') from (
      select source,
        coalesce(sum(hits) filter (where kind = 'visit'), 0) as visits,
        coalesce(sum(hits) filter (where kind = 'event' and name in ('lab-quiero-lugar', 'lab-aplicacion-clinicas', 'lab-aplicacion-aplicar')), 0) as lab,
        coalesce(sum(hits) filter (where kind = 'event' and name in ('booking-enviado', 'whatsapp')), 0) as booking
      from cur group by source) x)
  );
$$;
revoke all on function public.admin_site_traffic(integer) from public, anon;
grant execute on function public.admin_site_traffic(integer) to authenticated;
