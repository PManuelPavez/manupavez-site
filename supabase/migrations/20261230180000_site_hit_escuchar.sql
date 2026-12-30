-- Visitas: dos clics nuevos, "escuchar" (play en la web) y "ver-set" (video de un set en la web).
-- Misma función de 20261228170000_site_hit_patrones.sql con esos nombres en la lista (los permisos no cambian).
create or replace function public.site_hit(p_kind text, p_name text, p_source text, p_mobile boolean, p_new boolean default false)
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
    'home', 'clinicas', 'aplicar', 'shop', 'beat', 'patrones', 'bio', 'booking', 'presskit', 'pergamino',
    'home-en', 'bio-en', 'booking-en', 'presskit-en'
  ]) then
    null;
  elsif p_kind = 'event' and p_name = any (array[
    'lab-quiero-lugar', 'lab-aplicacion-clinicas', 'lab-aplicacion-aplicar', 'shop-checkout', 'shop-pago',
    'booking-pedir-fecha', 'booking-calendario-dia', 'booking-enviado', 'whatsapp', 'presskit-descarga',
    'beat-play', 'beat-guardar', 'beat-al-lab', 'patrones-al-beat', 'patrones-al-lab', 'fans-alta', 'spotify', 'youtube', 'soundcloud', 'instagram',
    'escuchar', 'ver-set'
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
