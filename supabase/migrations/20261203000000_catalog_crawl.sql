-- Catalog built WITHOUT AI: products come from the shops' own sitemap.xml + JSON-LD (lib/crawl, scripts/catalog-crawl.ts),
-- are tagged by rules (lib/catalog/tag-rules.ts) and checked by code (lib/catalog-check). The paid search is a deeper
-- search of this database (lib/search/db-search.ts); AI stays only for a photo / description (ai_pick) and dedications.

-- ---------------------------------------------------------------------------
-- allowed_shops: what the probe (npm run shops:probe) learned about each shop
-- ---------------------------------------------------------------------------
--   crawl_ok            the shop may be crawled: robots.txt allows it, a sitemap exists, >= 4 of 5 sample pages had a price
--   crawl_rate          share (0..1) of the 5 sample product pages that had a usable price in JSON-LD / meta
--   has_jsonld          at least one sample page had a JSON-LD Product
--   sitemap_url         the sitemap (or sitemap index) the crawler starts from
--   product_url_pattern regular expression (source text) matching product page addresses in that sitemap
--   crawl_cursor        where the next crawl run continues (JSON, see lib/crawl/cursor.ts); null = start from the beginning
--   last_crawl_at       when the last crawl run finished with this shop (the run starts with the shops crawled longest ago)
--   categories          quiz interests (ALLOWED_TAGS) the shop is a good source for
--   tier                general (broad shop) | category (specialist in a few interests) | niche (small fandom/craft shop)
alter table public.allowed_shops
  add column if not exists crawl_ok            boolean     not null default false,
  add column if not exists crawl_rate          numeric(4, 3) check (crawl_rate is null or crawl_rate between 0 and 1),
  add column if not exists has_jsonld          boolean     not null default false,
  add column if not exists sitemap_url         text,
  add column if not exists product_url_pattern text,
  add column if not exists crawl_cursor        text,
  add column if not exists categories          text[]      not null default '{}',
  add column if not exists tier                text        not null default 'general',
  add column if not exists last_probe_at       timestamptz,
  add column if not exists last_crawl_at       timestamptz,
  add column if not exists probe_note          text;

alter table public.allowed_shops drop constraint if exists allowed_shops_tier_check;
alter table public.allowed_shops
  add constraint allowed_shops_tier_check check (tier in ('general', 'category', 'niche'));

-- ---------------------------------------------------------------------------
-- products: crawled products
-- ---------------------------------------------------------------------------
--   source         crawl = read from the shop's own product page (network 'direct', commission 0, no shop photo stored)
--   brand          from JSON-LD
--   crawl_category the breadcrumb path of the shop, e.g. 'Dom > Kuchnia > Ekspresy do kawy' (input of the category map)
--   shop_domain    the allowed_shops.domain the product was crawled from
--   name_key       normalized product name: (shop_domain, name_key) is unique among crawled products
alter table public.products
  add column if not exists brand          text,
  add column if not exists crawl_category text,
  add column if not exists shop_domain    text,
  add column if not exists name_key       text;

alter table public.products drop constraint if exists products_source_check;
alter table public.products
  add constraint products_source_check check (source in ('catalog_build', 'feed', 'web_search', 'manual', 'crawl'));

create unique index if not exists products_crawl_name_key_idx
  on public.products (shop_domain, name_key)
  where source = 'crawl' and name_key is not null;
create index if not exists products_shop_domain_idx on public.products (shop_domain) where shop_domain is not null;

-- ---------------------------------------------------------------------------
-- catalog_runs: one row per run of the catalog workflow (crawl / tag / verify / probe / coverage)
-- ---------------------------------------------------------------------------
create table if not exists public.catalog_runs (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('probe', 'crawl', 'tag', 'verify', 'coverage', 'all')),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null default 'running' check (status in ('running', 'completed', 'partial', 'failed')),
  added       integer not null default 0,
  updated     integer not null default 0,
  rejected    integer not null default 0,
  minutes     numeric(8, 2) not null default 0,
  -- { shopsWithErrors: [...], rejectedByReason: {...}, ... }: no personal data
  details     jsonb not null default '{}'::jsonb
);

create index if not exists catalog_runs_started_idx on public.catalog_runs (started_at desc);
alter table public.catalog_runs enable row level security;

-- ---------------------------------------------------------------------------
-- recommend_pool: crawled products and the shop tier
-- ---------------------------------------------------------------------------
--   - p_tags (optional): products sharing a tag with it come first, so a large pool does not push the wanted interests
--     out of the p_limit window; the rest is a stable pseudo-random sample (never ordered by commission).
--   - p_recipient (optional): clicks_recipient_30d counts the clicks of results for that recipient (the "bestsellers" of the last fallback).
--   - p_fresh_days (optional): only products whose page was checked within that many days (the paid search uses 3).
--   - shop_tier: the allowed shop's tier, for the niche-shop bonus of lib/recommend/score.ts.
--   - a crawled product without any tag is not offered (it waits for a map entry, status pending).
drop function if exists public.recommend_pool(numeric, numeric, text[], integer);
drop function if exists public.recommend_pool(numeric, numeric, text[], integer, text[]);
drop function if exists public.recommend_pool(numeric, numeric, text[], integer, text[], text);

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
  clicks_recipient_30d integer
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
         coalesce(c.n_recipient, 0) as clicks_recipient_30d
  from pool p
  left join popular c on c.product_id = p.id
  where p.host is not null
    and exists (select 1 from shops s where p.host = s.domain or p.host like '%.' || s.domain)
  order by
    case when p_tags is not null and p.tags && p_tags then 0 else 1 end,
    md5(p.id::text)
  limit greatest(1, least(p_limit, 3000));
$$;

revoke execute on function public.recommend_pool(numeric, numeric, text[], integer, text[], text, integer) from public, anon, authenticated;
grant execute on function public.recommend_pool(numeric, numeric, text[], integer, text[], text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- catalog_stats: the numbers shown in the paid offer ("N checked products from M Polish shops")
-- ---------------------------------------------------------------------------
create or replace function public.catalog_stats()
returns table (products integer, shops integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)::integer as products,
         count(distinct coalesce(p.shop_domain, p.merchant))::integer as shops
  from public.products p
  where p.status = 'active'
    and p.in_stock
    and p.network <> 'demo'
    and not ('none' = any(coalesce(p.recipients, '{}'::text[])))
    and not (p.source = 'crawl' and cardinality(p.tags) = 0);
$$;

revoke execute on function public.catalog_stats() from public, anon, authenticated;
grant execute on function public.catalog_stats() to service_role;
