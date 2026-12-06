-- 014 · Wartezeit: Kugeln gleichmäßig auf alle Drucker verteilen – auch wenn manche schon belegt sind.
-- Jede wartende Kugel (in Bestell-Reihenfolge) kommt auf den Drucker, auf dem sie am frühesten fertig wäre
-- (Zeitpunkt, an dem der Drucker frei wird + Druckzeit der Platte mit dieser Kugel mehr).
-- Pro Runde bekommt jeder Drucker höchstens eine Platte (max. Kugeln pro Platte aus den Einstellungen).
-- Mit 1 Drucker rechnet es wie vorher.

create or replace function public._schedule(p_extra int default 0, p_write boolean default true)
returns timestamptz
language plpgsql set search_path = public as $$
declare
  s        public.settings;
  free     timestamptz[];
  fin      timestamptz[];
  cnt      int[];
  asg      int[];
  p        record;
  idx      int;
  best     int;
  bestt    timestamptz;
  t        timestamptz;
  ids      uuid[];
  nreal    int;
  total    int;
  done     int := 0;
  r        int;
  j        int;
  extra_end timestamptz := null;
  td       date := public._today();
begin
  select * into s from public.settings where id = 1;
  free := array_fill(now(), array[s.printers]);

  for p in select * from public.plates where status = 'druck' order by started_at loop
    idx := least(greatest(p.printer, 1), s.printers);
    t   := greatest(p.started_at + make_interval(mins => p.minutes), now() + interval '2 minutes');
    free[idx] := greatest(free[idx], t);
    if p_write then
      update public.items set est_end = t where plate_id = p.id and status = 'druck';
    end if;
  end loop;

  select coalesce(array_agg(x.id order by x.paid_at, x.oid, x.pos), '{}') into ids from (
    select i.id, o.paid_at, o.id as oid, i.pos from public.items i join public.orders o on o.id = i.order_id
    where i.status = 'wartet' and o.status = 'bezahlt'
      and (o.pickup_day is null or o.pickup_day <= td)) x;
  nreal := coalesce(array_length(ids, 1), 0);
  total := nreal + greatest(p_extra, 0);

  while done < total loop
    r   := least(total - done, s.printers * greatest(s.max_per_plate, 1));
    cnt := array_fill(0, array[s.printers]);
    asg := array_fill(0, array[r]);
    for j in 1..r loop
      best := null; bestt := null;
      for idx in 1..s.printers loop
        if cnt[idx] < s.max_per_plate then
          t := free[idx] + make_interval(mins => public._plate_min(cnt[idx] + 1));
          if bestt is null or t < bestt then best := idx; bestt := t; end if;
        end if;
      end loop;
      cnt[best] := cnt[best] + 1;
      asg[j] := best;
    end loop;
    fin := free;
    for idx in 1..s.printers loop
      if cnt[idx] > 0 then fin[idx] := free[idx] + make_interval(mins => public._plate_min(cnt[idx])); end if;
    end loop;
    for j in 1..r loop
      if done + j <= nreal then
        if p_write then update public.items set est_end = fin[asg[j]] where id = ids[done + j]; end if;
      else
        extra_end := greatest(coalesce(extra_end, fin[asg[j]]), fin[asg[j]]);
      end if;
    end loop;
    free := fin;
    done := done + r;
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
