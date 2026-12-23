-- Pedidos de fecha (formulario de booking) guardados en el panel → Pedidos de fecha.
-- El aviso por mail a Manu sigue saliendo por FormSubmit; esto es la copia que no se pierde.
-- Escribe solo la Edge Function booking-lead (service_role). El admin lee y cambia el estado.

create table public.booking_leads (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  event_type text,
  message text not null,
  event_date date,                             -- si la eligió en el calendario
  lang text not null default 'es' check (lang in ('es', 'en')),
  status text not null default 'nuevo' check (status in ('nuevo', 'respondido', 'confirmado', 'descartado')),
  created_at timestamptz not null default now()
);
create index booking_leads_created_idx on public.booking_leads (created_at desc);
create index booking_leads_email_idx on public.booking_leads (email, created_at);

alter table public.booking_leads enable row level security;
revoke all on public.booking_leads from anon, authenticated;
create policy booking_leads_admin_read on public.booking_leads
  for select to authenticated using (public.is_admin());
create policy booking_leads_admin_update on public.booking_leads
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, update (status) on public.booking_leads to authenticated;
