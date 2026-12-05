-- 012 · Abholung am nächsten Markttag: auch das Ende ("bis 18:00 Uhr") mitschicken
-- _order_json: pickup_until · public_info/estimate: next_close (Marktende des nächsten Markttags)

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

create or replace function public.estimate(p_count int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e timestamptz; cl timestamptz; nd date;
begin
  e := public._schedule(least(greatest(p_count,1), 40), false);
  cl := public._closing_today();
  nd := public._next_market_day();
  return jsonb_build_object('eta', e, 'minutes', greatest(5, ceil(extract(epoch from (e - now()))/60)::int),
                            'too_late', cl is not null and e > cl, 'closing', cl,
                            'next_day', nd, 'next_open', public._pickup_from(nd),
                            'next_close', public._market_ts((select closing from public.settings where id=1), nd));
end $$;
