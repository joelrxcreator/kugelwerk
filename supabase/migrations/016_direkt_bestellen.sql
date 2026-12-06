-- 016 · Direkt bestellen (ohne Kassen-QR-Code): Bestellung geht sofort in die Warteschlange,
--       bezahlt wird bei der Abholung (orders.collect = noch kassieren). Kunde kann selbst zurücknehmen,
--       solange noch keine Kugel im Druck ist. Schalter: settings.direct_order (Backoffice).
alter table public.settings add column if not exists direct_order boolean not null default false;
alter table public.orders   add column if not exists collect boolean not null default false;

create or replace function public.create_order(p_items jsonb, p_next boolean default false) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.settings; tok text; oid uuid; n int; it jsonb; nm text; vr text; k int := 0; tot numeric;
  cl timestamptz; nd date; later boolean := false;
begin
  select * into s from public.settings where id = 1;
  if not s.accepting then raise exception 'not_accepting'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'bad_items'; end if;
  n := jsonb_array_length(p_items);
  if n < 1 or n > s.max_items then raise exception 'bad_count'; end if;
  cl := public._closing_today();
  nd := public._next_market_day();
  if coalesce(p_next, false) and nd is not null then later := true; end if;
  if not later and cl is not null and public._schedule(n, false) > cl then
    if nd is null then raise exception 'sold_out'; end if;
    later := true;
  end if;
  if (select count(*) from public.orders where (status = 'unbezahlt' or paid_by = 'direkt')
      and created_at > now() - interval '10 minutes') >= 120 then
    raise exception 'busy';
  end if;
  tot := n * case when n >= s.bulk_from then s.price_bulk else s.price_single end;
  tok := encode(gen_random_bytes(24), 'hex');
  insert into public.orders (token_hash, total, item_count, pickup_day)
    values (public._sha(tok), tot, n, case when later then nd end) returning id into oid;
  for it in select * from jsonb_array_elements(p_items) loop
    k := k + 1;
    nm := regexp_replace(btrim(coalesce(it->>'name','')), '\s+', ' ', 'g');
    vr := coalesce(it->>'variant','');
    if char_length(nm) < 1 or char_length(nm) > 16
       or nm !~ '^[A-Za-zÀ-ÖØ-öø-ÿĀ-žẞ'' .&-]+$' or nm !~ '[A-Za-zÀ-ÖØ-öø-ÿĀ-žẞ]' then
      raise exception 'bad_name:%', k;
    end if;
    if not exists (select 1 from jsonb_array_elements(s.variants) v where v->>'key' = vr and (v->>'active')::boolean) then
      raise exception 'bad_variant:%', k;
    end if;
    insert into public.items (order_id, pos, name, variant) values (oid, k, nm, vr);
  end loop;
  -- Direkt bestellen: sofort in die Warteschlange, bezahlt wird bei der Abholung
  if s.direct_order then
    update public.orders set status = 'bezahlt', paid_at = now(), number = public._next_number(),
           day = public._today(), paid_by = 'direkt', collect = true
      where id = oid;
    perform public._schedule(0, true);
  end if;
  return jsonb_build_object('token', tok, 'order', public._order_json((select o from public.orders o where o.id = oid)));
end $$;

create or replace function public._order_json(o public.orders) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'status', o.status, 'number', o.number, 'total', o.total,
    'created_at', o.created_at, 'paid_at', o.paid_at, 'ready_at', o.ready_at,
    'picked_at', o.picked_at, 'eta', o.eta,
    'expires_at', o.created_at + make_interval(mins => (select unpaid_ttl_min from public.settings where id=1)),
    'pickup_day', o.pickup_day,
    'collect', o.collect,
    'can_cancel', o.status in ('unbezahlt','bezahlt') and (o.status = 'unbezahlt' or o.paid_by = 'direkt')
                  and not exists (select 1 from public.items i3 where i3.order_id = o.id and i3.status <> 'wartet'),
    'pickup_later', coalesce(o.pickup_day > public._today(), false),
    'pickup_from', public._pickup_from(o.pickup_day),
    'pickup_until', public._market_ts((select closing from public.settings where id=1), o.pickup_day),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                'name', i.name, 'variant', i.variant, 'status', i.status,
                'started_at', pl.started_at, 'minutes', pl.minutes) order by i.pos)
              from public.items i left join public.plates pl on pl.id = i.plate_id
              where i.order_id = o.id), '[]'::jsonb),
    'ahead', case when o.status = 'bezahlt' then
       (select count(*) from public.items i2 join public.orders o3 on o3.id = i2.order_id
        where i2.status = 'wartet' and o3.status = 'bezahlt'
          and (o3.pickup_day is null or o3.pickup_day <= public._today())
          and (o3.paid_at, o3.id) < (o.paid_at, o.id)) else 0 end
  )
$$;

create or replace function public.public_info() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.settings; w1 timestamptz; cl timestamptz; nd date; full_ boolean;
begin
  select * into s from public.settings where id = 1;
  w1 := public._schedule(1, false);
  cl := public._closing_today();
  nd := public._next_market_day();
  full_ := cl is not null and w1 > cl;
  return jsonb_build_object(
    'accepting', s.accepting,
    'direct_order', s.direct_order,
    'sold_out', full_ and nd is null,
    'today_full', full_,
    'closing', cl,
    'next_day', nd,
    'next_open', public._pickup_from(nd),
    'next_close', public._market_ts(s.closing, nd),
    'price_single', s.price_single, 'price_bulk', s.price_bulk, 'bulk_from', s.bulk_from,
    'max_items', s.max_items, 'unpaid_ttl_min', s.unpaid_ttl_min,
    'variants', (select jsonb_agg(v) from jsonb_array_elements(s.variants) v where (v->>'active')::boolean),
    'wait_minutes', greatest(5, ceil(extract(epoch from (w1 - now()))/60)::int),
    'eta', greatest(w1, now() + interval '5 minutes'),
    'notice', nullif(btrim(s.notice), ''),
    'notice_level', s.notice_level,
    'now', now()
  );
end $$;

create or replace function public.admin_state(p_session text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.settings; nd date; cl timestamptz; w1 timestamptz;
begin
  perform public._check_session(p_session);
  perform public._expire_unpaid();
  perform public._schedule(0, true);
  select * into s from public.settings where id = 1;
  nd := public._next_market_day();
  cl := public._closing_today();
  w1 := public._schedule(1, false);
  return jsonb_build_object(
    'now', now(),
    'today', public._today(),
    'settings', to_jsonb(s) - 'admin_pw_hash',
    'closing', cl,
    'next_day', nd,
    'next_open', public._pickup_from(nd),
    'today_full', cl is not null and w1 > cl,
    'wait_minutes', greatest(5, ceil(extract(epoch from (w1 - now()))/60)::int),
    'next_slip', coalesce((select max(slip) from public.orders), 0) + 1,
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'status', o.status, 'number', o.number, 'slip', o.slip, 'day', o.day, 'total', o.total,
        'item_count', o.item_count, 'created_at', o.created_at, 'paid_at', o.paid_at,
        'ready_at', o.ready_at, 'picked_at', o.picked_at, 'eta', o.eta, 'paid_by', o.paid_by, 'collect', o.collect,
        'pickup_day', o.pickup_day, 'pickup_later', coalesce(o.pickup_day > public._today(), false),
        'pickup_from', public._pickup_from(o.pickup_day),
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

create or replace function public.admin_update_settings(p_session text, p_patch jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._check_session(p_session);
  update public.settings set
    pay_code       = coalesce(nullif(regexp_replace(p_patch->>'pay_code','\D','','g'),''), pay_code),
    printers       = coalesce((p_patch->>'printers')::int, printers),
    plate_minutes  = coalesce((select array_agg(greatest(1,least(600,(x)::int))) from jsonb_array_elements_text(p_patch->'plate_minutes') x), plate_minutes),
    max_per_plate  = coalesce((p_patch->>'max_per_plate')::int, max_per_plate),
    extra_minutes  = coalesce((p_patch->>'extra_minutes')::int, extra_minutes),
    buffer_minutes = coalesce((p_patch->>'buffer_minutes')::int, buffer_minutes),
    accepting      = coalesce((p_patch->>'accepting')::boolean, accepting),
    price_single   = coalesce((p_patch->>'price_single')::numeric, price_single),
    price_bulk     = coalesce((p_patch->>'price_bulk')::numeric, price_bulk),
    bulk_from      = coalesce((p_patch->>'bulk_from')::int, bulk_from),
    unpaid_ttl_min = coalesce((p_patch->>'unpaid_ttl_min')::int, unpaid_ttl_min),
    max_items      = coalesce((p_patch->>'max_items')::int, max_items),
    variants       = coalesce(p_patch->'variants', variants),
    closing        = coalesce(p_patch->'closing', closing),
    opening        = coalesce(p_patch->'opening', opening),
    next_day       = coalesce((p_patch->>'next_day')::boolean, next_day),
    direct_order   = coalesce((p_patch->>'direct_order')::boolean, direct_order),
    notice         = coalesce(left(btrim(regexp_replace(p_patch->>'notice', '\s+', ' ', 'g')), 220), notice),
    notice_level   = case when p_patch->>'notice_level' in ('info','warn') then p_patch->>'notice_level' else notice_level end,
    updated_at     = now()
  where id = 1;
  perform public._schedule(0, true);
end $$;

-- Kunde nimmt seine Bestellung zurück: wie bisher unbezahlte, jetzt auch direkt bestellte –
-- aber nur, solange noch keine Kugel im Druck ist. (Rückgabe bleibt boolean wie bisher.)
create or replace function public.cancel_order(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.orders o set status = 'storniert', collect = false
  where o.token_hash = public._sha(p_token)
    and (o.status = 'unbezahlt' or (o.status = 'bezahlt' and o.paid_by = 'direkt'))
    and not exists (select 1 from public.items i where i.order_id = o.id and i.status <> 'wartet');
  if found then perform public._schedule(0, true); return true; end if;
  return false;
end $$;

-- Backoffice: kassiert / noch kassieren
create or replace function public.admin_set_collect(p_session text, p_order uuid, p_collect boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._check_session(p_session);
  update public.orders set collect = coalesce(p_collect, false) where id = p_order;
end $$;

revoke execute on function public.cancel_order(text), public.admin_set_collect(text, uuid, boolean) from public, authenticated;
grant execute on function public.cancel_order(text), public.admin_set_collect(text, uuid, boolean) to anon;
