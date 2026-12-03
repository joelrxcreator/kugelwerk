-- 009 · Hinweis vom Stand (Backoffice tippt eine Meldung, Kundenseite zeigt sie)
--       + public_info liefert die voraussichtliche Abholzeit (eta) für 1 Kugel

alter table public.settings add column if not exists notice text not null default '';
alter table public.settings add column if not exists notice_level text not null default 'warn';

create or replace function public.public_info() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.settings; w1 timestamptz; cl timestamptz;
begin
  select * into s from public.settings where id = 1;
  w1 := public._schedule(1, false);
  cl := public._closing_today();
  return jsonb_build_object(
    'accepting', s.accepting,
    'sold_out', cl is not null and w1 > cl,
    'closing', cl,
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
    notice         = coalesce(left(btrim(regexp_replace(p_patch->>'notice', '\s+', ' ', 'g')), 220), notice),
    notice_level   = case when p_patch->>'notice_level' in ('info','warn') then p_patch->>'notice_level' else notice_level end,
    updated_at     = now()
  where id = 1;
  perform public._schedule(0, true);
end $$;
