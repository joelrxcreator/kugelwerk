-- 017 · Nachrichten von Kunden an den Stand (zu einer Bestellung) + Nachrichtenzentrale im Backoffice
-- Nur hinzufügen, nichts löschen.

create table if not exists public.notes (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.orders(id),
  body       text not null,
  created_at timestamptz not null default now(),
  seen       boolean not null default false
);
create index if not exists notes_order_idx on public.notes(order_id);
create index if not exists notes_created_idx on public.notes(created_at);
alter table public.notes enable row level security;
revoke all on public.notes from anon, authenticated;

-- Kunde schreibt eine Nachricht (max. 300 Zeichen, max. 8 pro Bestellung, max. 1 pro 10 Sek.)
create or replace function public.add_note(p_token text, p_text text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.orders; t text := left(btrim(regexp_replace(coalesce(p_text,''), '\s+', ' ', 'g')), 300);
begin
  select * into o from public.orders where token_hash = public._sha(p_token);
  if o.id is null then raise exception 'not_found'; end if;
  if o.status not in ('unbezahlt','bezahlt','fertig') then raise exception 'note_closed'; end if;
  if char_length(t) < 1 then raise exception 'note_empty'; end if;
  if (select count(*) from public.notes where order_id = o.id) >= 8 then raise exception 'note_limit'; end if;
  if exists (select 1 from public.notes where order_id = o.id and created_at > now() - interval '10 seconds') then raise exception 'note_wait'; end if;
  insert into public.notes (order_id, body) values (o.id, t);
  return public._order_json(o);
end $$;

-- Nachrichten im Bestell-JSON für den Kunden (damit er sieht, was er geschickt hat)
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

-- Backoffice: Nachrichten der letzten 2 Tage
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
    where n.created_at > now() - interval '2 days'), '[]'::jsonb);
end $$;

create or replace function public.admin_notes_seen(p_session text, p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._check_session(p_session);
  update public.notes set seen = true where id = any(p_ids) and not seen;
end $$;

revoke execute on function public.add_note(text, text), public.admin_notes(text), public.admin_notes_seen(text, uuid[]) from public, authenticated;
grant execute on function public.add_note(text, text), public.admin_notes(text), public.admin_notes_seen(text, uuid[]) to anon;
