-- 010 · Abholnummern wieder bei #1 starten (z. B. nach dem Testen, vor dem Markt)
-- Laufen noch offene Bestellungen (bezahlt/fertig), geht es nach deren höchster Nummer weiter –
-- so gibt es nie zwei offene Bestellungen mit derselben Nummer. Gibt die nächste Nummer zurück.
create or replace function public.admin_reset_numbers(p_session text) returns int
language plpgsql security definer set search_path = public as $$
declare m int;
begin
  perform public._check_session(p_session);
  select coalesce(max(number), 0) into m from public.orders where status in ('bezahlt','fertig');
  insert into public.day_counters(day, last) values (date '2000-01-01', m)
    on conflict (day) do update set last = m;
  return m + 1;
end $$;

revoke execute on function public.admin_reset_numbers(text) from public, authenticated;
grant execute on function public.admin_reset_numbers(text) to anon;
