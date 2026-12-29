-- Estabilidad: cuatro arreglos chicos, sin cambiar cómo se usa nada.

-- 1. Códigos de puerta y PIN de socio: vencen solos después del evento.
--    Siguen SIN bloqueo por intentos (decisión de Manu, 12/11: nadie se traba en la puerta).
--    Puerta: hasta 2 días después de la fecha. Socio: hasta 30 días después.
create or replace function public.door_login(p_code text)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_ip text := public._hmac('door-ip:' || public._req_ip());
  v_id uuid;
  v_ev uuid;
  v_label text;
  v_name text;
  v_token text;
begin
  if coalesce(p_code, '') ~ '^\d{6}$' then
    select c.id, c.event_id, c.label, e.name into v_id, v_ev, v_label, v_name
    from public.door_codes c join public.events e on e.id = c.event_id
    where c.code_hash = public._hmac('door:' || p_code) and c.active and c.role = 'door' and e.active
      and (e.event_date is null or current_date <= e.event_date + 2);
  end if;

  if v_id is null then
    insert into public.door_attempts (ip_hash, ok) values (v_ip, false);
    perform pg_sleep(1); -- frena a quien prueba códigos, sin trabar a nadie
    return json_build_object('error', 'invalid');
  end if;

  insert into public.door_attempts (ip_hash, ok) values (v_ip, true);
  v_token := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.door_sessions (token_hash, code_id, event_id, expires_at, device, last_seen_at)
  values (public._hmac('door-token:' || v_token), v_id, v_ev, now() + interval '16 hours', public._req_device(), now());
  return json_build_object('token', v_token, 'label', v_label, 'event', v_name);
end;
$$;

create or replace function public.partner_login(p_pin text)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_ip text := public._hmac('partner-ip:' || public._req_ip());
  v_id uuid;
  v_ev uuid;
  v_label text;
  v_name text;
  v_token text;
begin
  if coalesce(p_pin, '') ~ '^\d{6}$' then
    select c.id, c.event_id, c.label, e.name into v_id, v_ev, v_label, v_name
    from public.door_codes c join public.events e on e.id = c.event_id
    where c.code_hash = public._hmac('partner:' || p_pin) and c.active and c.role = 'partner'
      and (e.event_date is null or current_date <= e.event_date + 30);
  end if;

  if v_id is null then
    insert into public.door_attempts (ip_hash, ok) values (v_ip, false);
    perform pg_sleep(1);
    return json_build_object('error', 'invalid');
  end if;

  insert into public.door_attempts (ip_hash, ok) values (v_ip, true);
  v_token := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.door_sessions (token_hash, code_id, event_id, expires_at, device, last_seen_at)
  values (public._hmac('door-token:' || v_token), v_id, v_ev, now() + interval '7 days', public._req_device(), now());
  return json_build_object('token', v_token, 'label', v_label, 'event', v_name);
end;
$$;

-- 2. Mail de la música: si falla, reintenta cada vez más espaciado (5 min, 10, 20… hasta 6 h),
--    unos 3 días en total. Así aguanta un día en que se agotó el cupo diario de mails.
create function public._music_can_send(d public.music_deliveries) returns boolean
language sql stable set search_path = '' as $$
  select d.attempts < 20 and (
    d.status = 'pending'
    or (d.status = 'failed' and d.updated_at < now() - least(interval '5 minutes' * power(2, greatest(d.attempts, 1) - 1), interval '6 hours'))
    or (d.status = 'sending' and d.updated_at < now() - interval '10 minutes'));
$$;
revoke all on function public._music_can_send(public.music_deliveries) from public, anon, authenticated;
grant execute on function public._music_can_send(public.music_deliveries) to service_role;

create or replace function public.music_due() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select o.id
    from public.orders o
    join public.music_releases r on r.product_id = o.product_id
    left join public.music_deliveries d on d.order_id = o.id
   where o.status = 'paid'
     and exists (select 1 from public.music_files_for(o.product_id))
     and (o.paid_at > now() - interval '7 days' or d.round > 1)
     and (d.order_id is null or public._music_can_send(d))
   order by o.paid_at
   limit 20;
$$;

create or replace function public.music_claim_deliveries() returns table (order_id uuid, round int)
language sql security definer set search_path = '' as $$
  insert into public.music_deliveries as d (order_id, status, attempts)
  select x, 'sending', 1 from public.music_due() x
  on conflict (order_id) do update
     set status = 'sending', attempts = d.attempts + 1, updated_at = now()
   where public._music_can_send(d)
  returning d.order_id, d.round;
$$;

-- 3. Historial de las tareas automáticas: se guardan 14 días (crecía sin límite).
select cron.schedule('cron-historial-limpieza', '40 4 * * *',
  $$ delete from cron.job_run_details where start_time < now() - interval '14 days' $$);

-- 4. Sync de Notion: cuándo se leyó entero a cada alumno (para saltear a los que no cambiaron).
alter table public.students add column notion_full_sync_at timestamptz;
