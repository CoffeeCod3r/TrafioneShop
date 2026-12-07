-- Ratings in paid results.
--   source  where the rated thing was shown: the free result or the paid "Więcej propozycji" (also from a pack).
--   kind    'product' (as before) or 'dedication': one "Przydały się dedykacje?" per result, without a product.
-- Backward compatible: code that sends neither column keeps writing free product votes (the defaults), and the
-- unique (result_id, product_id) it upserts on stays.
alter table public.feedback add column if not exists source text not null default 'free';
alter table public.feedback add column if not exists kind text not null default 'product';
alter table public.feedback alter column product_id drop not null;

alter table public.feedback drop constraint if exists feedback_source_check;
alter table public.feedback add constraint feedback_source_check check (source in ('free', 'paid'));
alter table public.feedback drop constraint if exists feedback_kind_check;
alter table public.feedback add constraint feedback_kind_check check (kind in ('product', 'dedication'));
alter table public.feedback drop constraint if exists feedback_kind_product_check;
alter table public.feedback add constraint feedback_kind_product_check check ((kind = 'product') = (product_id is not null));

-- NULL product_id never collides in unique (result_id, product_id): the dedication vote needs its own index.
create unique index if not exists feedback_dedication_idx on public.feedback (result_id) where kind = 'dedication';

-- As in 20261205000000_learning_loop.sql, with product votes only (free and paid alike).
create or replace function public.refresh_product_stats()
returns void
language sql
security definer
set search_path = ''
as $$
  with shown as (
    select unnest(r.product_ids) as product_id, count(*)::integer as n
    from public.results r
    where not r.is_test
    group by 1
  ),
  clicked as (
    select c.product_id, count(*)::integer as n
    from public.clicks c
    where not c.is_test and c.product_id is not null
    group by 1
  ),
  voted as (
    select f.product_id,
           (count(*) filter (where f.vote = 1))::integer as up,
           (count(*) filter (where f.vote = -1))::integer as down,
           (count(*) filter (where f.reason = 'poor_quality'))::integer as quality
    from public.feedback f
    where not f.is_test and f.product_id is not null
    group by 1
  ),
  merged as (
    select coalesce(s.product_id, c.product_id, v.product_id) as product_id,
           coalesce(s.n, 0) as impressions, coalesce(c.n, 0) as clicks,
           coalesce(v.up, 0) as up, coalesce(v.down, 0) as down, coalesce(v.quality, 0) as quality_reports
    from shown s
    full join clicked c on c.product_id = s.product_id
    full join voted v on v.product_id = coalesce(s.product_id, c.product_id)
  ),
  upserted as (
    insert into public.product_stats (product_id, impressions, clicks, up, down, quality_reports, updated_at)
    select m.product_id, m.impressions, m.clicks, m.up, m.down, m.quality_reports, now()
    from merged m
    where exists (select 1 from public.products p where p.id = m.product_id)
    on conflict (product_id) do update
      set impressions = excluded.impressions, clicks = excluded.clicks, up = excluded.up, down = excluded.down,
          quality_reports = excluded.quality_reports, updated_at = excluded.updated_at
    returning product_id, quality_reports
  )
  update public.products p
     set status = 'review'
    from upserted u
   where p.id = u.product_id and u.quality_reports >= 3 and p.status in ('active', 'pending');
$$;

revoke execute on function public.refresh_product_stats() from public, anon, authenticated;
grant execute on function public.refresh_product_stats() to service_role;
