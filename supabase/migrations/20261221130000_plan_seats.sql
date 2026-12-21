-- Cupos por plan + precio nuevo de Resonancia.
-- · seats_total / seats_taken: se editan desde el panel (Productos). seats_total vacío = sin límite.
-- · Con el plan completo la compra pública se frena en mp-checkout; los links del panel siguen andando.

alter table public.products
  add column if not exists seats_total int check (seats_total between 1 and 100),
  add column if not exists seats_taken int not null default 0 check (seats_taken between 0 and 100);

-- La descripción vuelve a la normal: el aviso "CUPOS COMPLETOS" que se puso a mano el 21/12 ahora lo muestran los cupos
update public.products set seats_total = 6, seats_taken = 6,
  description = 'Mentoría 1:1 para terminar tu música con criterio.', updated_at = now() where slug = 'mentoria-mensual';
update public.products set seats_total = 4, seats_taken = 1, price_usd = 100, updated_at = now() where slug = 'ep-listo-para-enviar';
