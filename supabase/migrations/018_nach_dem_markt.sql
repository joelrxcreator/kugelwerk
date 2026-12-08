-- 018 · Nach dem Markt: Nachbestellen mit Kontaktdaten, Bezahlen freiwillig (auf Spendenbasis).
--       Schalter: settings.after_market (Backoffice → Einstellungen). Aus = alles wie auf dem Markt.
--       Kontakt-E-Mail für die Kundenseite: settings.contact_email (leer = E-Mail aus dem Impressum).
--       Nachbestellungen: orders.paid_by = 'nachbestellt', Kontakt in orders.contact_* (nur fürs Backoffice).
-- Nur hinzufügen, nichts löschen.

alter table public.settings add column if not exists after_market  boolean not null default false;
alter table public.settings add column if not exists contact_email text    not null default '';
alter table public.orders   add column if not exists contact_name  text;
alter table public.orders   add column if not exists contact_email text;
alter table public.orders   add column if not exists contact_phone text;
alter table public.orders   add column if not exists contact_note  text;

-- create_order bekommt ein drittes, freiwilliges Argument (Kontakt). Alte Fassung ersetzen,
-- sonst gäbe es zwei gleichnamige Funktionen und die Seite wüsste nicht, welche gemeint ist.
drop function if exists public.create_order(jsonb, boolean);

create or replace function public.create_order(p_items jsonb, p_next boolean default false, p_contact jsonb default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.settings; tok text; oid uuid; n int; it jsonb; nm text; vr text; k int := 0; tot numeric;
  cl timestamptz; nd date; later boolean := false;
  c_name text; c_mail text; c_phone text; c_note text;
begin
  select * into s from public.settings where id = 1;
  if not s.accepting then raise exception 'not_accepting'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'bad_items'; end if;
  n := jsonb_array_length(p_items);
  if n < 1 or n > s.max_items then raise exception 'bad_count'; end if;

  if s.after_market then
    -- Nach dem Markt: keine Wartezeit-/Markttag-Logik, dafür Kontakt Pflicht
    c_name  := left(btrim(regexp_replace(coalesce(p_contact->>'name',''),  '\s+', ' ', 'g')), 60);
    c_mail  := left(lower(btrim(coalesce(p_contact->>'email',''))), 120);
    c_phone := left(btrim(regexp_replace(coalesce(p_contact->>'phone',''), '[^0-9+ /()-]', '', 'g')), 30);
    c_note  := left(btrim(regexp_replace(coalesce(p_contact->>'note',''),  '\s+', ' ', 'g')), 300);
    if char_length(c_name) < 2 then raise exception 'contact_name'; end if;
    if c_mail <> '' and c_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'contact_email'; end if;
    if c_mail = '' and char_length(regexp_replace(c_phone, '\D', '', 'g')) < 6 then raise exception 'contact_missing'; end if;
  else
    cl := public._closing_today();
    nd := public._next_market_day();
    if coalesce(p_next, false) and nd is not null then later := true; end if;
    if not later and cl is not null and public._schedule(n, false) > cl then
      if nd is null then raise exception 'sold_out'; end if;
      later := true;
    end if;
  end if;

  if (select count(*) from public.orders where (status = 'unbezahlt' or paid_by in ('direkt','nachbestellt'))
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

  if s.after_market then
    -- Nachbestellung: gleich in die Liste (mit Nummer), Bezahlen freiwillig → nicht „noch kassieren“
    update public.orders set status = 'bezahlt', paid_at = now(), number = public._next_number(),
           day = public._today(), paid_by = 'nachbestellt', collect = false,
           contact_name = c_name, contact_email = nullif(c_mail, ''), contact_phone = nullif(c_phone, ''),
           contact_note = nullif(c_note, '')
      where id = oid;
    perform public._schedule(0, true);
  elsif s.direct_order then
    -- Direkt bestellen: sofort in die Warteschlange, bezahlt wird bei der Abholung
    update public.orders set status = 'bezahlt', paid_at = now(), number = public._next_number(),
           day = public._today(), paid_by = 'direkt', collect = true
      where id = oid;
    perform public._schedule(0, true);
  end if;
  return jsonb_build_object('token', tok, 'order', public._order_json((select o from public.orders o where o.id = oid)));
end $$;

revoke execute on function public.create_order(jsonb, boolean, jsonb) from public, authenticated;
grant execute on function public.create_order(jsonb, boolean, jsonb) to anon;

-- Bestell-JSON für den Kunden: + late (Nachbestellung) – Kontaktdaten bleiben draußen
create or replace function public._order_json(o public.orders) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'status', o.status, 'number', o.number, 'total', o.total,
    'created_at', o.created_at, 'paid_at', o.paid_at, 'ready_at', o.ready_at,
    'picked_at', o.picked_at, 'eta', o.eta,
    'expires_at', o.created_at + make_interval(mins => (select unpaid_ttl_min from public.settings where id=1)),
    'pickup_day', o.pickup_day,
    'collect', o.collect,
    'late', o.paid_by = 'nachbestellt',
    'can_cancel', o.status in ('unbezahlt','bezahlt') and (o.status = 'unbezahlt' or o.paid_by in ('direkt','nachbestellt'))
                  and not exists (select 1 from public.items i3 where i3.order_id = o.id and i3.status <> 'wartet'),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('body', n.body, 'at', n.created_at, 'seen', n.seen) order by n.created_at)
              from public.notes n where n.order_id = o.id), '[]'::jsonb),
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

-- Kunde nimmt zurück: jetzt auch Nachbestellungen (solange nichts im Druck ist)
create or replace function public.cancel_order(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.orders o set status = 'storniert', collect = false
  where o.token_hash = public._sha(p_token)
    and (o.status = 'unbezahlt' or (o.status = 'bezahlt' and o.paid_by in ('direkt','nachbestellt')))
    and not exists (select 1 from public.items i where i.order_id = o.id and i.status <> 'wartet');
  if found then perform public._schedule(0, true); return true; end if;
  return false;
end $$;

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
    'after_market', s.after_market,
    'contact_email', nullif(btrim(s.contact_email), ''),
    'sold_out', not s.after_market and full_ and nd is null,
    'today_full', not s.after_market and full_,
    'closing', case when s.after_market then null else cl end,
    'next_day', case when s.after_market then null else nd end,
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

-- Backoffice: + Kontaktdaten der Nachbestellungen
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
        'contact', case when o.contact_name is not null or o.contact_email is not null or o.contact_phone is not null then
          jsonb_build_object('name', o.contact_name, 'email', o.contact_email, 'phone', o.contact_phone, 'note', o.contact_note) end,
        'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'pos', i.pos, 'name', i.name,
                    'variant', i.variant, 'status', i.status, 'plate_id', i.plate_id, 'est_end', i.est_end)
                    order by i.pos) from public.items i where i.order_id = o.id)
      ) order by coalesce(o.paid_at, o.created_at))
      from public.orders o
      where o.status in ('unbezahlt','bezahlt','fertig')
         or (o.status = 'verfallen' and o.created_at > now() - interval '4 hours')
         or (o.status in ('abgeholt','storniert') and coalesce(o.picked_at, o.paid_at, o.created_at) > now() - interval '18 hours')
         or (o.paid_by = 'nachbestellt' and o.status in ('abgeholt','storniert') and coalesce(o.picked_at, o.paid_at, o.created_at) > now() - interval '30 days')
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
    after_market   = coalesce((p_patch->>'after_market')::boolean, after_market),
    contact_email  = coalesce(left(lower(btrim(p_patch->>'contact_email')), 120), contact_email),
    notice         = coalesce(left(btrim(regexp_replace(p_patch->>'notice', '\s+', ' ', 'g')), 220), notice),
    notice_level   = case when p_patch->>'notice_level' in ('info','warn') then p_patch->>'notice_level' else notice_level end,
    updated_at     = now()
  where id = 1;
  perform public._schedule(0, true);
end $$;

-- Nachrichten: nach dem Markt kommen sie seltener, daher 30 statt 2 Tage anzeigen
create or replace function public.admin_notes(p_session text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._check_session(p_session);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', n.id, 'order_id', n.order_id, 'body', n.body, 'at', n.created_at, 'seen', n.seen,
      'number', o.number, 'slip', o.slip, 'status', o.status,
      'names', (select string_agg(i.name, ', ' order by i.pos) from public.items i where i.order_id = o.id))
    order by n.created_at desc)
    from public.notes n join public.orders o on o.id = n.order_id
    where n.created_at > now() - interval '30 days'), '[]'::jsonb);
end $$;
