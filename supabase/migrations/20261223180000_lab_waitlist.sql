-- Lista de espera de los planes del Lab ("AVISAME SI SE LIBERA") → panel, "Lista de espera".
-- (La tabla waitlist es otra cosa: la de entradas de eventos.)
--
-- · lab_waitlist: una fila por persona y plan. La anota lab-apply al enviar el formulario de /clinicas,
--   solo si ese plan está completo en ese momento.
-- · lab_waitlist_mails: cada mail tal cual salió. lab_waitlist_sends: a quién; la clave impide repetirlo.
-- Escriben las Edge Functions (service_role); el admin lee y cambia el estado.

create table public.lab_waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  name text not null,
  plan_slug text not null,
  message text,
  status text not null default 'espera' check (status in ('espera', 'entro', 'quitado')),
  created_at timestamptz not null default now(),
  unique (email, plan_slug)
);

create table public.lab_waitlist_mails (
  id uuid primary key,
  plan_slug text not null,
  kind text not null check (kind in ('lugar', 'otro')),   -- lugar: se liberó un lugar · otro: ofrecer otra cosa
  subject text not null check (length(subject) between 1 and 150),
  body text not null check (length(body) between 1 and 5000),
  cta_label text,
  cta_url text check (cta_url is null or cta_url ~ '^https://'),
  created_at timestamptz not null default now()
);

-- sending: reservado (si queda así, no se sabe si salió: NO se reintenta) · sent · failed (se puede reintentar)
create table public.lab_waitlist_sends (
  mail_id uuid not null references public.lab_waitlist_mails (id) on delete cascade,
  person_id uuid not null references public.lab_waitlist (id) on delete cascade,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  error text,
  updated_at timestamptz not null default now(),
  primary key (mail_id, person_id)
);
create index lab_waitlist_sends_person_idx on public.lab_waitlist_sends (person_id);

alter table public.lab_waitlist enable row level security;
alter table public.lab_waitlist_mails enable row level security;
alter table public.lab_waitlist_sends enable row level security;
revoke all on public.lab_waitlist, public.lab_waitlist_mails, public.lab_waitlist_sends from anon, authenticated;
create policy lab_waitlist_admin_read on public.lab_waitlist for select to authenticated using (public.is_admin());
create policy lab_waitlist_admin_update on public.lab_waitlist for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy lab_waitlist_mails_admin_read on public.lab_waitlist_mails for select to authenticated using (public.is_admin());
create policy lab_waitlist_sends_admin_read on public.lab_waitlist_sends for select to authenticated using (public.is_admin());
grant select, update (status) on public.lab_waitlist to authenticated;
grant select on public.lab_waitlist_mails, public.lab_waitlist_sends to authenticated;
grant all on public.lab_waitlist, public.lab_waitlist_mails, public.lab_waitlist_sends to service_role;

-- Anota a la persona si el plan está completo. Devuelve si quedó en la lista.
-- Repetirse no cambia su lugar; volver después de haber salido la pone al final.
create function public.lab_waitlist_join(p_email text, p_name text, p_plan text, p_message text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text;
begin
  select slug into v_slug from public.products
  where category = 'mentorias' and active and lower(name) = lower(trim(p_plan))
    and seats_total > 0 and coalesce(seats_taken, 0) >= seats_total
  limit 1;
  if v_slug is null then return false; end if;

  insert into public.lab_waitlist as w (email, name, plan_slug, message)
  values (lower(trim(p_email)), trim(p_name), v_slug, nullif(trim(p_message), ''))
  on conflict (email, plan_slug) do update set
    name = excluded.name,
    message = coalesce(excluded.message, w.message),
    created_at = case when w.status = 'espera' then w.created_at else now() end,
    status = 'espera';
  return true;
end;
$$;
revoke all on function public.lab_waitlist_join(text, text, text, text) from public, anon, authenticated;
grant execute on function public.lab_waitlist_join(text, text, text, text) to service_role;

-- Reserva a quién le falta este mail (hasta p_limit). Atómico: dos clics no duplican.
create function public.lab_waitlist_claim(p_mail uuid, p_limit int)
returns table (person_id uuid, email text)
language sql
security definer
set search_path = ''
as $$
  with pick as (
    select w.id from public.lab_waitlist w
    join public.lab_waitlist_mails m on m.id = p_mail and m.plan_slug = w.plan_slug
    left join public.lab_waitlist_sends s on s.mail_id = m.id and s.person_id = w.id
    where w.status = 'espera' and (s.person_id is null or s.status = 'failed')
    order by w.created_at
    limit least(greatest(p_limit, 1), 100)
  ),
  claimed as (
    insert into public.lab_waitlist_sends as s (mail_id, person_id)
    select p_mail, id from pick
    on conflict (mail_id, person_id) do update set status = 'sending', error = null, updated_at = now()
      where s.status = 'failed'
    returning s.person_id
  )
  select w.id, w.email from claimed c join public.lab_waitlist w on w.id = c.person_id order by w.created_at;
$$;
revoke all on function public.lab_waitlist_claim(uuid, int) from public, anon, authenticated;
grant execute on function public.lab_waitlist_claim(uuid, int) to service_role;
