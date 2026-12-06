-- 015 · Eigener Druck (ohne Bestellung): Drucker als belegt markieren, z. B. Testdruck/Vorschau-Kugel.
-- Zählt für die Wartezeit mit (Drucker ist so lange belegt). plates.note = kurze Beschreibung.
alter table public.plates add column if not exists note text;

create or replace function public.admin_start_own_plate(p_session text, p_printer int, p_minutes int, p_note text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  perform public._check_session(p_session);
  insert into public.plates(printer, minutes, note)
    values (greatest(p_printer, 1), greatest(1, least(coalesce(p_minutes, 25), 600)),
            coalesce(nullif(left(btrim(coalesce(p_note, '')), 40), ''), 'Eigener Druck'))
    returning id into pid;
  perform public._schedule(0, true);
  return pid;
end $$;

revoke execute on function public.admin_start_own_plate(text, int, int, text) from public, authenticated;
grant execute on function public.admin_start_own_plate(text, int, int, text) to anon;
