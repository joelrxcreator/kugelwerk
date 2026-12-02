-- Nummernsuche auf der Kundenseite: App-Nummer (12 / #12) oder Zettel-Nummer (Z17 / Z017).
-- Gibt nur den Status zurück (keine Namen) – ist also KEIN Abholnachweis.
-- lookup_number(int) bleibt für ältere Seiten bestehen.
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
  return jsonb_build_object('number', o.number, 'slip', o.slip, 'status', o.status, 'eta', o.eta, 'item_count', o.item_count);
end $$;
revoke execute on function public.lookup_order(text) from public, authenticated;
grant execute on function public.lookup_order(text) to anon;
