-- Free "algorithm first" path (lib/recommend/score.ts).
--
-- recommend_pool: the ONE query of the algorithm. Hard filters that belong to the database:
--   in stock, not demo, price within the widened budget band, link verified (status active, or a trusted feed product
--   before its first check: the warm-up rule of lib/catalog/warmup.ts), never a children's item (recipients 'none'),
--   and the stored outbound link (affiliate_url, where /go leads) on https with its host in allowed_shops or in the
--   affiliate network domains passed by the caller (the same rule as lib/outbound.ts).
-- Scoring, age/gender and diversity run in TypeScript. clicks_30d is the popularity used by the last fallback.
create or replace function public.recommend_pool(
  p_min_price numeric,
  p_max_price numeric,
  p_network_domains text[],
  p_limit integer default 1500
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
  clicks_30d integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with shops as (
    select lower(s.domain) as domain from public.allowed_shops s where s.active
    union
    select lower(d) from unnest(coalesce(p_network_domains, '{}'::text[])) as d
  ),
  popular as (
    select k.product_id, count(*)::integer as n
    from public.clicks k
    where k.product_id is not null and k.created_at > now() - interval '30 days'
    group by k.product_id
  ),
  -- The host is extracted once per product (not once per product x shop pair).
  pool as materialized (
    select p.*, lower(substring(p.affiliate_url from '^https://([^/:?#@]+)')) as host
    from public.products p
    where p.in_stock
      and p.network <> 'demo'
      and p.price_pln between p_min_price and p_max_price
      and (p.status = 'active' or (p.status = 'pending' and p.network in ('webepartners', 'awin')))
      and not ('none' = any(coalesce(p.recipients, '{}'::text[])))
  )
  select p.id, p.name, p.price_pln, p.merchant, p.category, p.tags, p.recipients, p.gift_types, p.lifestyles,
         p.network, p.status, p.affiliate_url, p.rec_tags, p.age_min, p.age_max, p.gender, p.tagged_at,
         coalesce(c.n, 0) as clicks_30d
  from pool p
  left join popular c on c.product_id = p.id
  where p.host is not null
    and exists (select 1 from shops s where p.host = s.domain or p.host like '%.' || s.domain)
  order by p.price_pln
  limit greatest(1, least(p_limit, 3000));
$$;

revoke execute on function public.recommend_pool(numeric, numeric, text[], integer) from public, anon, authenticated;
grant execute on function public.recommend_pool(numeric, numeric, text[], integer) to service_role;

-- Which free path produced a result / a usage row: algo (quiz only, no AI), algo_kw (description fully understood by
-- the dictionary, no AI), ai_pick (one Haiku call choosing from the algorithm's candidates), paid.
alter table public.results
  add column if not exists path text check (path is null or path in ('algo', 'algo_kw', 'ai_pick', 'paid'));
alter table public.ai_usage
  add column if not exists path text check (path is null or path in ('algo', 'algo_kw', 'ai_pick', 'paid'));

-- New free_source values: the path itself, and its fallbacks (AI failed / daily budget / hourly limit).
alter table public.results drop constraint if exists results_free_source_check;
alter table public.results
  add constraint results_free_source_check
  check (free_source in ('web', 'cache', 'catalog', 'catalog_budget', 'catalog_device', 'catalog_fallback', 'warm',
                         'algo', 'algo_kw', 'ai_pick', 'ai_fallback', 'ai_budget', 'ai_limit'));
