-- 020 · „Bitte melden“: pro Bestellung im Backoffice einschaltbar. Der Kunde sieht auf seiner
--       Bestellseite oben einen Kasten „Bitte melde dich bei mir“ (E-Mail / Nachricht).
--       orders.ask_contact_at = seit wann angefragt (null = aus). Nur hinzufügen, nichts löschen.

alter table public.orders add column if not exists ask_contact_at timestamptz;

create or replace function public.admin_set_ask_contact(p_session text, p_order uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._check_session(p_session);
  update public.orders set ask_contact_at = case when coalesce(p_on, false) then now() end where id = p_order;
end $$;

revoke execute on function public.admin_set_ask_contact(text, uuid, boolean) from public, authenticated;
grant execute on function public.admin_set_ask_contact(text, uuid, boolean) to anon;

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
    'ask_contact_at', o.ask_contact_at,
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
        'ask_contact_at', o.ask_contact_at,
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

