-- Tienda de música (lowtide.html): temas propios de Manu, con entrega por link privado.
--
-- No toca el cobro: mp-checkout, mp-webhook y la tabla orders quedan igual. La entrega MIRA el pedido:
-- si está pago, se puede descargar; si se devuelve la plata, el link deja de andar solo.
--
--  · products          → título, precio y visible/oculto (sección nueva "musica").
--  · music_releases    → tapa, fragmento y datos del tema.
--  · music_files       → archivos que recibe quien compra (solo admin; el público nunca los ve).
--  · music_deliveries  → mail con el link y cantidad de descargas, un renglón por pedido.
--  · Archivos: "musica-publica" (tapas y fragmentos) y "musica-privada" (los temas completos).

-- 1. Sección nueva del catálogo
alter table public.products drop constraint products_category_check;
alter table public.products add constraint products_category_check
  check (category in ('mentorias', 'clinicas', 'mixmaster', 'musica', 'otros'));

-- 2. Datos del tema
create table public.music_releases (
  product_id uuid primary key references public.products(id) on delete cascade,
  genre text check (char_length(genre) <= 60),
  bpm int check (bpm between 40 and 250),
  music_key text check (char_length(music_key) <= 20),
  released_on date,
  cover_path text check (char_length(cover_path) <= 200),
  preview_path text check (char_length(preview_path) <= 200),
  created_at timestamptz not null default now()
);
alter table public.music_releases enable row level security;
revoke all on public.music_releases from anon, authenticated;
grant select on public.music_releases to anon;
grant select, insert, update, delete on public.music_releases to authenticated;
grant all on public.music_releases to service_role;
create policy music_releases_public_read on public.music_releases
  for select to anon, authenticated
  using (exists (select 1 from public.products p where p.id = product_id and p.active and p.price_usd is not null));
create policy music_releases_admin on public.music_releases
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

create table public.music_files (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.music_releases(product_id) on delete cascade,
  path text not null unique check (char_length(path) <= 200),
  name text not null check (char_length(name) between 1 and 160),
  size_bytes bigint not null check (size_bytes > 0),
  created_at timestamptz not null default now()
);
create index music_files_product_idx on public.music_files (product_id);
alter table public.music_files enable row level security;
revoke all on public.music_files from anon, authenticated;
grant select, insert, update, delete on public.music_files to authenticated;
grant all on public.music_files to service_role;
create policy music_files_admin on public.music_files
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 3. Entregas
create table public.music_deliveries (
  order_id uuid primary key references public.orders(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  attempts int not null default 0,
  round int not null default 1,          -- sube cuando Manu reenvía el mail desde el panel
  downloads int not null default 0,
  emailed_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
alter table public.music_deliveries enable row level security;
revoke all on public.music_deliveries from anon, authenticated;
grant select on public.music_deliveries to authenticated;
grant all on public.music_deliveries to service_role;
create policy music_deliveries_admin_read on public.music_deliveries
  for select to authenticated using (public.is_admin());

-- Pedidos de música pagos a los que les falta el mail
create function public.music_due() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select o.id
    from public.orders o
    join public.music_releases r on r.product_id = o.product_id
    left join public.music_deliveries d on d.order_id = o.id
   where o.status = 'paid'
     and exists (select 1 from public.music_files f where f.product_id = o.product_id)
     and (o.paid_at > now() - interval '7 days' or d.round > 1)
     and (d.order_id is null
          or (d.attempts < 5 and (d.status in ('pending', 'failed')
                                  or (d.status = 'sending' and d.updated_at < now() - interval '10 minutes'))))
   order by o.paid_at
   limit 20;
$$;
revoke all on function public.music_due() from public, anon, authenticated;
grant execute on function public.music_due() to service_role;

-- Reserva los envíos: dos llamadas a la vez nunca toman el mismo pedido
create function public.music_claim_deliveries() returns table (order_id uuid, round int)
language sql security definer set search_path = '' as $$
  insert into public.music_deliveries as d (order_id, status, attempts)
  select x, 'sending', 1 from public.music_due() x
  on conflict (order_id) do update
     set status = 'sending', attempts = d.attempts + 1, updated_at = now()
   where d.attempts < 5
     and (d.status in ('pending', 'failed') or (d.status = 'sending' and d.updated_at < now() - interval '10 minutes'))
  returning d.order_id, d.round;
$$;
revoke all on function public.music_claim_deliveries() from public, anon, authenticated;
grant execute on function public.music_claim_deliveries() to service_role;

-- Suma una descarga; false = llegó al tope (link compartido)
create function public.music_count_download(p_order uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.music_deliveries as d (order_id, downloads) values (p_order, 1)
  on conflict (order_id) do update set downloads = d.downloads + 1 where d.downloads < 30;
  return found;
end;
$$;
revoke all on function public.music_count_download(uuid) from public, anon, authenticated;
grant execute on function public.music_count_download(uuid) to service_role;

-- Botón "Reenviar mail" del panel: vuelve a mandar y renueva las descargas
create function public.music_resend(p_order uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed'; end if;
  insert into public.music_deliveries as d (order_id, round)
  select o.id, 2 from public.orders o
    join public.music_releases r on r.product_id = o.product_id
   where o.id = p_order and o.status = 'paid'
  on conflict (order_id) do update
     set status = 'pending', attempts = 0, downloads = 0, round = d.round + 1, last_error = null, updated_at = now()
   where d.status <> 'sending' or d.updated_at < now() - interval '10 minutes';
  return found;
end;
$$;
revoke all on function public.music_resend(uuid) from public, anon;
grant execute on function public.music_resend(uuid) to authenticated;

-- 4. Archivos. 50 MB por archivo es el tope del plan gratuito de Supabase.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('musica-publica', 'musica-publica', true, 6291456, array['image/jpeg', 'audio/mpeg']),
  ('musica-privada', 'musica-privada', false, 52428800, null);
create policy musica_admin on storage.objects
  for all to authenticated
  using (bucket_id in ('musica-publica', 'musica-privada') and public.is_admin())
  with check (bucket_id in ('musica-publica', 'musica-privada') and public.is_admin());

-- 5. Cada 5 minutos, solo si hay alguien esperando su link
select cron.schedule(
  'music-delivery-5min',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://psnprhzowknhfylvgcci.supabase.co/functions/v1/music-delivery',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-notify-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'lab_notify_secret')
    ),
    body := '{"action":"send"}'::jsonb,
    timeout_milliseconds := 30000
  )
  where exists (select 1 from public.music_due());
  $$
);
