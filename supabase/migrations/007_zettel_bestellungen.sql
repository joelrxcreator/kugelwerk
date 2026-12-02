-- Zettel-Bestellungen: Bestellungen direkt im Backoffice anlegen
-- (z. B. vom Papier-Bestellzettel mit vorgedruckter Nummer Z001, Z002 …).
-- - neue Spalte orders.slip = Zettel-Nummer (nur bei Papier-Bestellungen)
-- - Papier-Bestellungen bekommen KEINE App-Nummer (#..), sondern nur ihre Z-Nummer
-- - ohne Zettel-Nummer bekommt die Bestellung eine normale fortlaufende #-Nummer
-- - admin_state liefert slip mit
-- Bestehendes bleibt unverändert.

alter table public.orders add column if not exists slip int check (slip between 1 and 9999);
create unique index if not exists orders_slip_idx on public.orders(slip)
  where slip is not null and status <> 'storniert';

create or replace function public.admin_create_order(p_session text, p_items jsonb, p_slip int default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.settings; oid uuid; n int; it jsonb; nm text; vr text; k int := 0; tot numeric; nr int;
begin
  perform public._check_session(p_session);
  select * into s from public.settings where id = 1;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'bad_items'; end if;
  n := jsonb_array_length(p_items);
  if n < 1 or n > 40 then raise exception 'bad_count'; end if;
  if p_slip is not null and (p_slip < 1 or p_slip > 9999) then raise exception 'bad_slip'; end if;
  if p_slip is not null and exists (select 1 from public.orders where slip = p_slip and status <> 'storniert') then
    raise exception 'slip_taken';
  end if;
  tot := n * case when n >= s.bulk_from then s.price_bulk else s.price_single end;
  nr := case when p_slip is null then public._next_number() else null end;
  insert into public.orders (token_hash, status, total, item_count, paid_at, number, day, paid_by, slip)
    values (public._sha(encode(gen_random_bytes(24), 'hex')), 'bezahlt', tot, n, now(), nr, public._today(),
            case when p_slip is null then 'backoffice' else 'zettel' end, p_slip)
    returning id into oid;
  for it in select * from jsonb_array_elements(p_items) loop
    k := k + 1;
    nm := regexp_replace(btrim(coalesce(it->>'name','')), '\s+', ' ', 'g');
    vr := coalesce(it->>'variant','');
    if char_length(nm) < 1 or char_length(nm) > 16
       or nm !~ '^[A-Za-zÀ-ÖØ-öø-ÿĀ-žẞ'' .&-]+$' or nm !~ '[A-Za-zÀ-ÖØ-öø-ÿĀ-žẞ]' then
      raise exception 'bad_name:%', k;
    end if;
    if not exists (select 1 from jsonb_array_elements(s.variants) v where v->>'key' = vr) then
      raise exception 'bad_variant:%', k;
    end if;
    insert into public.items (order_id, pos, name, variant) values (oid, k, nm, vr);
  end loop;
  perform public._schedule(0, true);
  return jsonb_build_object('id', oid, 'number', nr, 'slip', p_slip, 'total', tot);
end $$;

create or replace function public.admin_state(p_session text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.settings;
begin
  perform public._check_session(p_session);
  perform public._expire_unpaid();
  perform public._schedule(0, true);
  select * into s from public.settings where id = 1;
  return jsonb_build_object(
    'now', now(),
    'settings', to_jsonb(s) - 'admin_pw_hash',
    'closing', public._closing_today(),
    'wait_minutes', greatest(5, ceil(extract(epoch from (public._schedule(1,false) - now()))/60)::int),
    'next_slip', coalesce((select max(slip) from public.orders), 0) + 1,
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'status', o.status, 'number', o.number, 'slip', o.slip, 'day', o.day, 'total', o.total,
        'item_count', o.item_count, 'created_at', o.created_at, 'paid_at', o.paid_at,
        'ready_at', o.ready_at, 'picked_at', o.picked_at, 'eta', o.eta, 'paid_by', o.paid_by,
        'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'pos', i.pos, 'name', i.name,
                    'variant', i.variant, 'status', i.status, 'plate_id', i.plate_id, 'est_end', i.est_end)
                    order by i.pos) from public.items i where i.order_id = o.id)
      ) order by coalesce(o.paid_at, o.created_at))
      from public.orders o
      where o.status in ('unbezahlt','bezahlt','fertig')
         or (o.status = 'verfallen' and o.created_at > now() - interval '4 hours')
         or (o.status in ('abgeholt','storniert') and coalesce(o.picked_at, o.paid_at, o.created_at) > now() - interval '18 hours')
    ), '[]'::jsonb),
    'plates', coalesce((select jsonb_agg(to_jsonb(p) order by p.started_at)
      from public.plates p where p.status = 'druck'
         or (p.status = 'fertig' and p.finished_at > now() - interval '3 hours')), '[]'::jsonb),
    'stats', jsonb_build_object(
      'today_orders', (select count(*) from public.orders where day = public._today() and status <> 'storniert'),
      'today_items',  (select coalesce(sum(item_count),0) from public.orders where day = public._today() and status <> 'storniert'),
      'today_revenue',(select coalesce(sum(total),0) from public.orders where day = public._today() and status <> 'storniert'))
  );
end $$;

revoke execute on function public.admin_create_order(text, jsonb, int) from public, authenticated;
grant execute on function public.admin_create_order(text, jsonb, int) to anon;
