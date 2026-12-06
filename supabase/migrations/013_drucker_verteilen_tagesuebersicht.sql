-- 013 · Wartezeit: Kugeln auf freie Drucker verteilen (statt immer volle Platten auf einen Drucker)
--       + Tages-Übersicht im Backoffice (Umsatz/Kugeln je Markttag, nur lesen)
-- Regel: Für die nächste Platte wird gezählt, wie viele Drucker frei werden, bevor eine volle Platte
-- auf dem ersten freien Drucker fertig wäre. Auf so viele Drucker werden die restlichen Kugeln verteilt.
-- Mit 1 Drucker rechnet es genau wie vorher.

create or replace function public._schedule(p_extra int default 0, p_write boolean default true)
returns timestamptz
language plpgsql set search_path = public as $$
declare
  s        public.settings;
  free     timestamptz[];
  p        record;
  idx      int;
  best     int;
  ids      uuid[];
  nreal    int;
  total    int;
  done     int := 0;
  rem      int;
  fullp    int;
  lim      timestamptz;
  k        int;
  n        int;
  chunk    uuid[];
  en       timestamptz;
  extra_end timestamptz := null;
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

  select coalesce(array_agg(x.id order by x.paid_at, x.oid, x.pos), '{}') into ids from (
    select i.id, o.paid_at, o.id as oid, i.pos from public.items i join public.orders o on o.id = i.order_id
    where i.status = 'wartet' and o.status = 'bezahlt'
      and (o.pickup_day is null or o.pickup_day <= td)) x;
  nreal := coalesce(array_length(ids, 1), 0);
  total := nreal + greatest(p_extra, 0);

  while done < total loop
    rem := total - done;
    best := 1;
    for idx in 1..s.printers loop if free[idx] < free[best] then best := idx; end if; end loop;
    fullp := least(s.max_per_plate, rem);
    lim := free[best] + make_interval(mins => public._plate_min(fullp));
    k := 0;
    for idx in 1..s.printers loop if free[idx] < lim then k := k + 1; end if; end loop;
    n := least(fullp, ceil(rem::numeric / greatest(k, 1))::int);
    en := free[best] + make_interval(mins => public._plate_min(n));
    free[best] := en;
    if done < nreal then
      chunk := ids[done + 1 : least(done + n, nreal)];
      if p_write then update public.items set est_end = en where id = any(chunk); end if;
    end if;
    if done + n > nreal then extra_end := greatest(coalesce(extra_end, en), en); end if;
    done := done + n;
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

-- Tages-Übersicht (nur lesen): bezahlte Bestellungen je Markttag, Betrag wie beim Bestellen gespeichert
create or replace function public.admin_days(p_session text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._check_session(p_session);
  return coalesce((select jsonb_agg(d order by d->>'day' desc) from (
    select jsonb_build_object(
      'day', o.day,
      'orders', count(*),
      'items', sum(o.item_count),
      'revenue', sum(o.total),
      'picked', count(*) filter (where o.status = 'abgeholt'),
      'open', count(*) filter (where o.status in ('bezahlt','fertig')),
      'online', count(*) filter (where o.paid_by = 'code'),
      'paper', count(*) filter (where o.paid_by = 'zettel'),
      'manual', count(*) filter (where o.paid_by = 'backoffice'),
      'motifs', (select jsonb_object_agg(v, c) from (
          select i.variant v, count(*) c from public.items i join public.orders o2 on o2.id = i.order_id
          where o2.day = o.day and o2.status in ('bezahlt','fertig','abgeholt') group by i.variant) m)
    ) d
    from public.orders o
    where o.day is not null and o.status in ('bezahlt','fertig','abgeholt')
    group by o.day) t), '[]'::jsonb);
end $$;

revoke execute on function public.admin_days(text) from public, authenticated;
grant execute on function public.admin_days(text) to anon;
