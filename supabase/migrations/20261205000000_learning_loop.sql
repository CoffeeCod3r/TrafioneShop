-- Learning loop: what visitors do with the products teaches the ranking (lib/recommend/score.ts qualityScore).
--   feedback       one "trafione" / "nie to" per product of a result (+ an optional reason). No personal data: no IP,
--                  no device id, no free text; is_test as in the other tables (lib/mode.ts isTestTraffic).
--   product_stats  per product: impressions (free results that showed it), clicks, thumbs, "poor quality" reports.
--                  Rebuilt nightly by refresh_product_stats() (pg_cron, 03:15 UTC) from real traffic only.
--   status review  3+ "poor quality" reports take a product out of results until someone looks at it.
--   experiment     the A/B variant a result was made in (lib/experiments.ts), for the conversion report.
-- The commission plays no part in any of this (see /jak-zarabiamy).

create table if not exists public.feedback (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  result_id  uuid not null references public.results(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  vote       smallint not null check (vote in (1, -1)),
  reason     text check (reason is null or reason in ('too_expensive', 'not_their_style', 'already_has', 'poor_quality')),
  is_test    boolean not null default false,
  unique (result_id, product_id)
);
create index if not exists feedback_product_idx on public.feedback (product_id);
create index if not exists feedback_created_idx on public.feedback (created_at desc);
alter table public.feedback enable row level security;

create table if not exists public.product_stats (
  product_id      uuid primary key references public.products(id) on delete cascade,
  impressions     integer not null default 0,
  clicks          integer not null default 0,
  up              integer not null default 0,
  down            integer not null default 0,
  quality_reports integer not null default 0,
  updated_at      timestamptz not null default now()
);
alter table public.product_stats enable row level security;

alter table public.results add column if not exists experiment text check (experiment is null or experiment ~ '^[a-z0-9-]{1,40}:[a-z0-9-]{1,20}$');

-- 'review': taken out of the pool (in_stock false) until a person decides.
alter table public.products drop constraint if exists products_status_check;
alter table public.products
  add constraint products_status_check check (status in ('active', 'pending', 'out_of_stock', 'broken', 'review'));

-- A feed import that marks a product in stock must not undo a review.
create or replace function public.products_sync_status()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if tg_op = 'INSERT' then
    if new.status is null then
      new.status := case when new.in_stock then 'pending' else 'out_of_stock' end;
    end if;
    new.in_stock := new.status in ('active', 'pending');
    return new;
  end if;

  if new.status is distinct from old.status then
    new.in_stock := new.status in ('active', 'pending');
  elsif new.in_stock is distinct from old.in_stock then
    new.status := case
      when old.status = 'review' then 'review'
      when new.in_stock then (case when old.status in ('active', 'pending') then old.status else 'pending' end)
      when old.status = 'broken' then 'broken'
      else 'out_of_stock'
    end;
    new.in_stock := new.status in ('active', 'pending');
  end if;
  return new;
end;
$function$;

-- Rebuilds product_stats from real traffic (is_test = false) and sends products with 3+ quality reports to review.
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
    where not f.is_test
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

select cron.unschedule(jobid) from cron.job where jobname = 'refresh-product-stats';
select cron.schedule('refresh-product-stats', '15 3 * * *', 'select public.refresh_product_stats()');

-- recommend_pool: the same as 20261203000000_catalog_crawl.sql plus the product's stats (zeros when none yet).
drop function if exists public.recommend_pool(numeric, numeric, text[], integer, text[], text, integer);

create or replace function public.recommend_pool(
  p_min_price numeric,
  p_max_price numeric,
  p_network_domains text[],
  p_limit integer default 1500,
  p_tags text[] default null,
  p_recipient text default null,
  p_fresh_days integer default null
)
returns table (
  id uuid,
  name text,
  price_pln numeric,
  merchant text,
  category text,
  tags text[],
  recipients text[],
  gift_types text[],
  lifestyles text[],
  network text,
  status text,
  affiliate_url text,
  rec_tags jsonb,
  age_min integer,
  age_max integer,
  gender text,
  tagged_at timestamptz,
  clicks_30d integer,
  shop_tier text,
  clicks_recipient_30d integer,
  impressions integer,
  stat_clicks integer,
  thumbs_up integer,
  thumbs_down integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with shops as (
    select lower(s.domain) as domain, s.tier as tier from public.allowed_shops s where s.active
    union all
    select lower(d), null from unnest(coalesce(p_network_domains, '{}'::text[])) as d
  ),
  popular as (
    select k.product_id, count(*)::integer as n,
           (count(*) filter (where p_recipient is not null and r.recipient = p_recipient))::integer as n_recipient
    from public.clicks k
    left join public.results r on r.id = k.result_id
    where k.product_id is not null and k.created_at > now() - interval '30 days'
    group by k.product_id
  ),
  pool as materialized (
    select p.*, lower(substring(p.affiliate_url from '^https://([^/:?#@]+)')) as host
    from public.products p
    where p.in_stock
      and p.network <> 'demo'
      and p.price_pln between p_min_price and p_max_price
      and (p.status = 'active' or (p.status = 'pending' and p.network in ('webepartners', 'awin')))
      and not ('none' = any(coalesce(p.recipients, '{}'::text[])))
      and not (p.source = 'crawl' and cardinality(p.tags) = 0)
      and (p_fresh_days is null or greatest(p.last_check_at, p.checked_at) > now() - make_interval(days => p_fresh_days))
  )
  select p.id, p.name, p.price_pln, p.merchant, p.category, p.tags, p.recipients, p.gift_types, p.lifestyles,
         p.network, p.status, p.affiliate_url, p.rec_tags, p.age_min, p.age_max, p.gender, p.tagged_at,
         coalesce(c.n, 0) as clicks_30d,
         (select s.tier from shops s where p.host = s.domain or p.host like '%.' || s.domain order by s.tier nulls last limit 1) as shop_tier,
         coalesce(c.n_recipient, 0) as clicks_recipient_30d,
         coalesce(st.impressions, 0) as impressions,
         coalesce(st.clicks, 0) as stat_clicks,
         coalesce(st.up, 0) as thumbs_up,
         coalesce(st.down, 0) as thumbs_down
  from pool p
  left join popular c on c.product_id = p.id
  left join public.product_stats st on st.product_id = p.id
  where p.host is not null
    and exists (select 1 from shops s where p.host = s.domain or p.host like '%.' || s.domain)
  order by
    case when p_tags is not null and p.tags && p_tags then 0 else 1 end,
    md5(p.id::text)
  limit greatest(1, least(p_limit, 3000));
$$;

revoke execute on function public.recommend_pool(numeric, numeric, text[], integer, text[], text, integer) from public, anon, authenticated;
grant execute on function public.recommend_pool(numeric, numeric, text[], integer, text[], text, integer) to service_role;
