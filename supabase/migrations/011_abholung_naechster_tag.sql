-- 011 · Abholung am nächsten Markttag (Samstag bestellen -> Sonntag abholen)
-- orders.pickup_day: null = Abholung am Bestelltag; Datum = Abholung erst an diesem Markttag.
-- Bestellungen für einen späteren Tag zählen nicht zur heutigen Warteschlange/Wartezeit.
-- Am Abholtag selbst rücken sie automatisch nach vorne (früh bezahlt = früh dran).
-- settings.next_day: Option an/aus · settings.opening: Marktbeginn je Tag (für „ab 12:00 Uhr“).

alter table public.orders   add column if not exists pickup_day date;
alter table public.settings add column if not exists next_day boolean not null default true;
alter table public.settings add column if not exists opening jsonb not null default '{}'::jsonb;
update public.settings set opening = '{"2026-12-05":"15:30","2026-12-06":"12:00"}'::jsonb
  where id = 1 and opening = '{}'::jsonb;

-- Uhrzeit aus einer Tages-Tabelle ({"2026-12-06":"12:00"}) als Zeitpunkt (Europe/Berlin)
create or replace function public._market_ts(p_map jsonb, p_day date) returns timestamptz
language plpgsql stable set search_path = public as $$
declare t text := p_map ->> p_day::text;
begin
  if p_day is null or t is null or t !~ '^\d{1,2}:\d{2}$' then return null; end if;
  return ((p_day::text || ' ' || t)::timestamp) at time zone 'Europe/Berlin';
end $$;

-- nächster Markttag nach heute – nur wenn heute selbst ein Markttag ist und die Option an ist
create or replace function public._next_market_day() returns date
language plpgsql stable set search_path = public as $$
declare s public.settings; d date := public._today();
begin
  select * into s from public.settings where id = 1;
  if not s.next_day or public._closing_today() is null then return null; end if;
  return (select min(k::date) from jsonb_object_keys(s.closing) k
          where k ~ '^\d{4}-\d{2}-\d{2}$' and k::date > d);
end $$;

-- Abholbeginn eines Tages (Marktbeginn, sonst 10:00)
create or replace function public._pickup_from(p_day date) returns timestamptz
language sql stable set search_path = public as $$
  select coalesce(public._market_ts(s.opening, p_day),
                  ((p_day::text || ' 10:00')::timestamp) at time zone 'Europe/Berlin')
  from public.settings s where s.id = 1 and p_day is not null
$$;

-- Planung: nur Bestellungen für heute; spätere bekommen als eta den Abholbeginn ihres Tages
create or replace function public._schedule(p_extra int default 0, p_write boolean default true)
returns timestamptz
language plpgsql set search_path = public as $$
declare
  s        public.settings;
  free     timestamptz[];
  p        record;
  it       record;
  idx      int;
  best     int;
  chunk    uuid[] := '{}';
  en       timestamptz;
  extra_left int := greatest(p_extra, 0);
  extra_end  timestamptz := null;
  n        int;
  td       date := public._today();
begin
  select * into s from public.settings where id = 1;
  free := array_fill(now(), array[s.printers]);

  for p in select * from public.plates where status = 'druck' order by started_at loop
    idx := least(greatest(p.printer, 1), s.printers);
    en  := greatest(p.started_at + make_interval(mins => p.minutes), now() + interval '2 minutes');
    free[idx] := greatest(free[idx], en);
    if p_write then
      update public.items set est_end = en where plate_id = p.id and status = 'druck';
    end if;
  end loop;

  for it in
    select i.id from public.items i join public.orders o on o.id = i.order_id
    where i.status = 'wartet' and o.status = 'bezahlt'
      and (o.pickup_day is null or o.pickup_day <= td)
    order by o.paid_at, o.id, i.pos
  loop
    chunk := chunk || it.id;
    if array_length(chunk,1) >= s.max_per_plate then
      best := 1;
      for idx in 1..s.printers loop if free[idx] < free[best] then best := idx; end if; end loop;
      en := free[best] + make_interval(mins => public._plate_min(array_length(chunk,1)));
      free[best] := en;
      if p_write then update public.items set est_end = en where id = any(chunk); end if;
      chunk := '{}';
    end if;
  end loop;

  loop
    n := coalesce(array_length(chunk,1),0);
    exit when n = 0 and extra_left = 0;
    while n < s.max_per_plate and extra_left > 0 loop
      n := n + 1; extra_left := extra_left - 1;
    end loop;
    best := 1;
    for idx in 1..s.printers loop if free[idx] < free[best] then best := idx; end if; end loop;
    en := free[best] + make_interval(mins => public._plate_min(n));
    free[best] := en;
    if p_write and coalesce(array_length(chunk,1),0) > 0 then
      update public.items set est_end = en where id = any(chunk);
    end if;
    if n > coalesce(array_length(chunk,1),0) then extra_end := en; end if;
    chunk := '{}';
  end loop;

  if p_write then
    update public.orders o set eta = sub.e
    from (
      select i.order_id, max(coalesce(i.est_end, now()))
               + make_interval(mins => s.buffer_minutes + s.extra_minutes) as e
      from public.items i join public.orders o2 on o2.id = i.order_id
      where o2.status = 'bezahlt' and (o2.pickup_day is null or o2.pickup_day <= td)
      group by i.order_id
    ) sub
    where o.id = sub.order_id and o.eta is distinct from sub.e;
    update public.items i set est_end = null
      from public.orders o
      where o.id = i.order_id and o.pickup_day > td and i.status = 'wartet' and i.est_end is not null;
    update public.orders o set eta = public._pickup_from(o.pickup_day)
      where o.status = 'bezahlt' and o.pickup_day > td
        and o.eta is distinct from public._pickup_from(o.pickup_day);
  end if;

  if extra_end is not null then
    return extra_end + make_interval(mins => s.buffer_minutes + s.extra_minutes);
  end if;
  return null;
end $$;

create or replace function public._order_json(o public.orders) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'status', o.status, 'number', o.number, 'total', o.total,
    'created_at', o.created_at, 'paid_at', o.paid_at, 'ready_at', o.ready_at,
    'picked_at', o.picked_at, 'eta', o.eta,
    'expires_at', o.created_at + make_interval(mins => (select unpaid_ttl_min from public.settings where id=1)),
    'pickup_day', o.pickup_day,
    'pickup_later', coalesce(o.pickup_day > public._today(), false),
    'pickup_from', public._pickup_from(o.pickup_day),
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
    'sold_out', full_ and nd is null,
    'today_full', full_,
    'closing', cl,
    'next_day', nd,
    'next_open', public._pickup_from(nd),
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

create or replace function public.estimate(p_count int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e timestamptz; cl timestamptz; nd date;
begin
  e := public._schedule(least(greatest(p_count,1), 40), false);
  cl := public._closing_today();
  nd := public._next_market_day();
  return jsonb_build_object('eta', e, 'minutes', greatest(5, ceil(extract(epoch from (e - now()))/60)::int),
                            'too_late', cl is not null and e > cl, 'closing', cl,
                            'next_day', nd, 'next_open', public._pickup_from(nd));
end $$;

-- create_order bekommt p_next (Abholung am nächsten Markttag). Alte Version ersetzen,
-- damit Aufrufe nur mit p_items eindeutig bleiben (p_next hat einen Standardwert).
drop function if exists public.create_order(jsonb);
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
  if (select count(*) from public.orders where status = 'unbezahlt'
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
  return jsonb_build_object('token', tok, 'order', public._order_json((select o from public.orders o where o.id = oid)));
end $$;

-- Bezahlen: passt die Bestellung heute nicht mehr bis Marktende, automatisch auf den nächsten Markttag
create or replace function public.confirm_payment(p_token text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.orders; s public.settings; nr int; cl timestamptz; nd date; pd date;
begin
  perform public._expire_unpaid();
  select * into s from public.settings where id = 1;
  select * into o from public.orders where token_hash = public._sha(p_token) for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if not (o.status = 'unbezahlt' or (o.status = 'verfallen' and o.created_at > now() - interval '4 hours')) then
    return public._order_json(o);
  end if;
  if o.pay_attempts >= 8 then return jsonb_build_object('error', 'locked'); end if;
  if btrim(coalesce(p_code,'')) <> s.pay_code then
    -- Fehlversuch zählen (kein raise, sonst würde die Zählung zurückgerollt)
    update public.orders set pay_attempts = pay_attempts + 1 where id = o.id;
    return jsonb_build_object('error', 'wrong_code');
  end if;
  pd := o.pickup_day;
  if pd is not null and pd < public._today() then pd := null; end if;  -- Abholtag schon vorbei -> heute
  if pd is null then
    cl := public._closing_today();
    nd := public._next_market_day();
    if cl is not null and nd is not null and public._schedule(o.item_count, false) > cl then pd := nd; end if;
  end if;
  nr := public._next_number();
  update public.orders set status = 'bezahlt', paid_at = now(), number = nr, day = public._today(),
         paid_by = 'code', pickup_day = pd
    where id = o.id;
  perform public._schedule(0, true);
  return public._order_json((select x from public.orders x where x.id = o.id));
end $$;

-- Backoffice: Bestellung von Hand – optional für morgen (p_next), sonst automatisch wenn heute voll
drop function if exists public.admin_create_order(text, jsonb, int);
create or replace function public.admin_create_order(p_session text, p_items jsonb, p_slip int default null, p_next boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.settings; oid uuid; n int; it jsonb; nm text; vr text; k int := 0; tot numeric; nr int;
  cl timestamptz; nd date; pd date := null;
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
  nd := public._next_market_day();
  cl := public._closing_today();
  if nd is not null and (coalesce(p_next, false) or (cl is not null and public._schedule(n, false) > cl)) then
    pd := nd;
  end if;
  tot := n * case when n >= s.bulk_from then s.price_bulk else s.price_single end;
  nr := case when p_slip is null then public._next_number() else null end;
  insert into public.orders (token_hash, status, total, item_count, paid_at, number, day, paid_by, slip, pickup_day)
    values (public._sha(encode(gen_random_bytes(24), 'hex')), 'bezahlt', tot, n, now(), nr, public._today(),
            case when p_slip is null then 'backoffice' else 'zettel' end, p_slip, pd)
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
  return jsonb_build_object('id', oid, 'number', nr, 'slip', p_slip, 'total', tot, 'pickup_day', pd);
end $$;

-- Backoffice: Abholung einer Bestellung auf morgen verschieben oder zurück auf heute
create or replace function public.admin_set_pickup(p_session text, p_order uuid, p_next boolean) returns void
language plpgsql security definer set search_path = public as $$
declare nd date;
begin
  perform public._check_session(p_session);
  if p_next then
    nd := coalesce(public._next_market_day(),
                   (select min(k::date) from public.settings s, jsonb_object_keys(s.closing) k
                    where s.id = 1 and k ~ '^\d{4}-\d{2}-\d{2}$' and k::date > public._today()));
    if nd is null then raise exception 'no_next_day'; end if;
    update public.orders set pickup_day = nd where id = p_order and status in ('unbezahlt','bezahlt','fertig');
  else
    update public.orders set pickup_day = null where id = p_order;
  end if;
  perform public._schedule(0, true);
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
        'ready_at', o.ready_at, 'picked_at', o.picked_at, 'eta', o.eta, 'paid_by', o.paid_by,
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

create or replace function public.lookup_order(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.orders; c text := upper(regexp_replace(coalesce(p_code,''), '[\s#-]', '', 'g')); n int;
begin
  if c ~ '^Z\d{1,4}$' then
    n := substring(c from 2)::int;
    select * into o from public.orders where slip = n and status in ('bezahlt','fertig','abgeholt')
      order by paid_at desc limit 1;
  elsif c ~ '^\d{1,4}$' then
    n := c::int;
    select * into o from public.orders where number = n and slip is null and status in ('bezahlt','fertig','abgeholt')
      order by paid_at desc limit 1;
  else
    raise exception 'bad_code';
  end if;
  if not found then return null; end if;
  return jsonb_build_object('number', o.number, 'slip', o.slip, 'status', o.status, 'eta', o.eta, 'item_count', o.item_count,
    'pickup_later', coalesce(o.pickup_day > public._today(), false), 'pickup_from', public._pickup_from(o.pickup_day));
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
    notice         = coalesce(left(btrim(regexp_replace(p_patch->>'notice', '\s+', ' ', 'g')), 220), notice),
    notice_level   = case when p_patch->>'notice_level' in ('info','warn') then p_patch->>'notice_level' else notice_level end,
    updated_at     = now()
  where id = 1;
  perform public._schedule(0, true);
end $$;

-- Rechte: Hilfsfunktionen nicht öffentlich, API-Funktionen wie bisher für anon
revoke execute on function public._market_ts(jsonb, date), public._next_market_day(), public._pickup_from(date)
  from public, anon, authenticated;
revoke execute on function public.create_order(jsonb, boolean), public.admin_create_order(text, jsonb, int, boolean),
  public.admin_set_pickup(text, uuid, boolean) from public, authenticated;
grant execute on function public.create_order(jsonb, boolean), public.admin_create_order(text, jsonb, int, boolean),
  public.admin_set_pickup(text, uuid, boolean) to anon;
