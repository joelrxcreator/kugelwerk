-- 019 · Nachbestellung: nur der Name ist Pflicht, E-Mail/Telefon/Nachricht freiwillig.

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
    -- Nach dem Markt: keine Wartezeit-/Markttag-Logik; Name Pflicht, Rest freiwillig
    c_name  := left(btrim(regexp_replace(coalesce(p_contact->>'name',''),  '\s+', ' ', 'g')), 60);
    c_mail  := left(lower(btrim(coalesce(p_contact->>'email',''))), 120);
    c_phone := left(btrim(regexp_replace(coalesce(p_contact->>'phone',''), '[^0-9+ /()-]', '', 'g')), 30);
    c_note  := left(btrim(regexp_replace(coalesce(p_contact->>'note',''),  '\s+', ' ', 'g')), 300);
    if char_length(c_name) < 2 then raise exception 'contact_name'; end if;
    if c_mail <> '' and c_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'contact_email'; end if;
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

