-- EP y tracks: cada track es un producto propio (USD 2) y puede pertenecer a un EP (USD 6).
-- Quien compra el EP recibe los archivos de todos sus tracks, sin subirlos dos veces.
alter table public.music_releases
  add column ep_id uuid references public.music_releases(product_id) on delete set null,
  add column track_no int check (track_no between 1 and 40),
  add constraint music_releases_ep_not_self check (ep_id is distinct from product_id);
create index music_releases_ep_idx on public.music_releases (ep_id) where ep_id is not null;

-- Archivos que corresponden a una compra: los propios y, si es un EP, los de sus tracks
create function public.music_files_for(p_product uuid)
returns table (id uuid, name text, path text, size_bytes bigint)
language sql stable security definer set search_path = '' as $$
  select f.id, f.name, f.path, f.size_bytes
    from public.music_files f
    join public.music_releases r on r.product_id = f.product_id
   where r.product_id = p_product or r.ep_id = p_product
   order by r.track_no nulls first, f.name;
$$;
revoke all on function public.music_files_for(uuid) from public, anon, authenticated;
grant execute on function public.music_files_for(uuid) to service_role;

create or replace function public.music_due() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select o.id
    from public.orders o
    join public.music_releases r on r.product_id = o.product_id
    left join public.music_deliveries d on d.order_id = o.id
   where o.status = 'paid'
     and exists (select 1 from public.music_files_for(o.product_id))
     and (o.paid_at > now() - interval '7 days' or d.round > 1)
     and (d.order_id is null
          or (d.attempts < 5 and (d.status in ('pending', 'failed')
                                  or (d.status = 'sending' and d.updated_at < now() - interval '10 minutes'))))
   order by o.paid_at
   limit 20;
$$;
