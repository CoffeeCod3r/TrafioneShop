-- Recommendation reads under load (30 concurrent quizzes timed out, 57014).
--
-- 1. recommend_pool: same arguments, same rows, same order, but the shop of a product is matched once per DISTINCT
--    HOST instead of once per product (3 525 products x 93 domains = ~280 000 LIKE comparisons, most of the time),
--    and only the needed columns are materialized (no spill to disk). Used by the code already in production.
-- 2. recommend_candidates: at most 200 candidates. Hard filters (budget, status, age, gender, avoided interests,
--    excluded ids, freshness) and a first ranking by tags run in SQL; the full scoring stays in lib/recommend/score.ts.
--    The commission is not read anywhere here (see /jak-zarabiamy).
--
-- The index is in 20261207010100_products_status_price_idx.sql (CONCURRENTLY cannot run inside a transaction).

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
    select p.id, p.tags, lower(substring(p.affiliate_url from '^https://([^/:?#@]+)')) as host
    from public.products p
    where p.in_stock
      and p.network <> 'demo'
      and p.price_pln between p_min_price and p_max_price
      and (p.status = 'active' or (p.status = 'pending' and p.network in ('webepartners', 'awin')))
      and not ('none' = any(coalesce(p.recipients, '{}'::text[])))
      and not (p.source = 'crawl' and cardinality(p.tags) = 0)
      and (p_fresh_days is null or greatest(p.last_check_at, p.checked_at) > now() - make_interval(days => p_fresh_days))
  ),
  host_shop as materialized (
    select h.host, (array_agg(s.tier order by s.tier nulls last))[1] as tier
    from (select distinct host from pool where host is not null) h
    join shops s on h.host = s.domain or h.host like '%.' || s.domain
    group by h.host
  ),
  chosen as (
    select c.id, hs.tier,
           case when p_tags is not null and c.tags && p_tags then 0 else 1 end as hit,
           md5(c.id::text) as tie
    from pool c
    join host_shop hs on hs.host = c.host
    order by hit, tie
    limit greatest(1, least(p_limit, 3000))
  )
  select p.id, p.name, p.price_pln, p.merchant, p.category, p.tags, p.recipients, p.gift_types, p.lifestyles,
         p.network, p.status, p.affiliate_url, p.rec_tags, p.age_min, p.age_max, p.gender, p.tagged_at,
         coalesce(c.n, 0) as clicks_30d,
         x.tier as shop_tier,
         coalesce(c.n_recipient, 0) as clicks_recipient_30d,
         coalesce(st.impressions, 0) as impressions,
         coalesce(st.clicks, 0) as stat_clicks,
         coalesce(st.up, 0) as thumbs_up,
         coalesce(st.down, 0) as thumbs_down
  from chosen x
  join public.products p on p.id = x.id
  left join popular c on c.product_id = p.id
  left join public.product_stats st on st.product_id = p.id
  order by x.hit, x.tie;
$$;

create or replace function public.recommend_candidates(filters jsonb)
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
  with f as materialized (
    select
      (filters->>'min_price')::numeric as min_price,
      (filters->>'max_price')::numeric as max_price,
      coalesce((filters->>'range_low')::numeric, 0) as range_low,
      least(coalesce((filters->>'limit')::integer, 200), 200) as max_rows,
      (filters->>'fresh_days')::integer as fresh_days,
      (filters->>'age')::integer as age,
      coalesce(filters->>'gender', 'any') as gender,
      filters->>'click_recipient' as click_recipient,
      filters->>'lifestyle' as lifestyle,
      filters->>'gift_type' as gift_type,
      array(select jsonb_array_elements_text(coalesce(filters->'network_domains', '[]'::jsonb))) as network_domains,
      array(select jsonb_array_elements_text(coalesce(filters->'interests', '[]'::jsonb))) as interests,
      array(select jsonb_array_elements_text(coalesce(filters->'lifestyle_interests', '[]'::jsonb))) as lifestyle_interests,
      array(select jsonb_array_elements_text(coalesce(filters->'related', '[]'::jsonb))) as related,
      array(select jsonb_array_elements_text(coalesce(filters->'avoid', '[]'::jsonb))) as avoid,
      array(select jsonb_array_elements_text(coalesce(filters->'recipients', '[]'::jsonb))) as recipients,
      array(select jsonb_array_elements_text(coalesce(filters->'styles', '[]'::jsonb))) as styles,
      array(select jsonb_array_elements_text(coalesce(filters->'occasions', '[]'::jsonb))) as occasions,
      array(select jsonb_array_elements_text(coalesce(filters->'exclude_ids', '[]'::jsonb))::uuid) as exclude_ids
  ),
  shops as (
    select lower(s.domain) as domain, s.tier as tier from public.allowed_shops s where s.active
    union all
    select lower(d), null from f, unnest(f.network_domains) as d
  ),
  popular as (
    select k.product_id, count(*)::integer as n,
           (count(*) filter (where r.recipient = (select click_recipient from f)))::integer as n_recipient
    from public.clicks k
    left join public.results r on r.id = k.result_id
    where k.product_id is not null and k.created_at > now() - interval '30 days'
    group by k.product_id
  ),
  pool as materialized (
    select p.id, p.price_pln, p.merchant, p.category, p.network, p.tags, p.recipients, p.gift_types, p.lifestyles,
           p.rec_tags, lower(substring(p.affiliate_url from '^https://([^/:?#@]+)')) as host
    from public.products p, f
    where p.in_stock
      and p.network <> 'demo'
      and p.status in ('active', 'pending')
      and (p.status = 'active' or p.network in ('webepartners', 'awin'))
      and p.price_pln between f.min_price and f.max_price
      and not ('none' = any(coalesce(p.recipients, '{}'::text[])))
      and not (p.source = 'crawl' and cardinality(p.tags) = 0)
      and (f.fresh_days is null or greatest(p.last_check_at, p.checked_at) > now() - make_interval(days => f.fresh_days))
      and (f.gender = 'any' or coalesce(p.gender, 'any') not in ('male', 'female') or p.gender = f.gender)
      and case
            when f.age is not null then (p.age_min is null or f.age >= p.age_min) and (p.age_max is null or f.age <= p.age_max)
            else p.age_max is null or p.age_max > 12 or 'child' = any(f.recipients)
          end
      and not (coalesce(p.tags, '{}'::text[]) && f.avoid)
      and not coalesce(p.rec_tags->'interests' ?| f.avoid, false)
      and not (p.id = any(f.exclude_ids))
  ),
  host_shop as materialized (
    select h.host, (array_agg(s.tier order by s.tier nulls last))[1] as tier
    from (select distinct host from pool where host is not null) h
    join shops s on h.host = s.domain or h.host like '%.' || s.domain
    group by h.host
  ),
  -- MATERIALIZED below: without it the planner re-evaluates the score subqueries inside every sort key (2x slower).
  counted as materialized (
    select c.id, c.price_pln, c.merchant, c.category, c.network, hs.tier,
      (select count(*) from unnest(f.interests) w where w = any(c.tags) or coalesce(c.rec_tags->'interests' ? w, false)) as n_interest,
      (select count(*) from unnest(f.lifestyle_interests) w where w = any(c.tags) or coalesce(c.rec_tags->'interests' ? w, false)) as n_lifestyle,
      (coalesce(c.tags && f.related, false) or coalesce(c.rec_tags->'interests' ?| f.related, false)) as is_related,
      (coalesce(c.recipients && f.recipients, false) or coalesce(c.rec_tags->'recipients' ?| f.recipients, false)) as for_recipient,
      (select count(*) from unnest(f.styles) w where coalesce(c.rec_tags->'styles' ? w, false)) as n_style,
      (select count(*) from unnest(f.occasions) w where coalesce(c.rec_tags->'occasions' ? w, false)) as n_occasion,
      (coalesce(f.lifestyle = any(c.lifestyles), false))::integer + (coalesce(f.gift_type = any(c.gift_types), false))::integer as fit
    from pool c
    join host_shop hs on hs.host = c.host
    cross join f
  ),
  -- The weights of WEIGHTS in lib/recommend/score.ts (a first cut; the exact score is computed there).
  scored as materialized (
    select x.id, lower(x.merchant) as shop, lower(coalesce(x.category, '')) as category, md5(x.id::text) as tie,
      (x.n_interest > 0 or x.is_related) as matched,
      (x.network = 'direct') as is_direct,
      (x.price_pln < f.range_low) as below_range,
      x.n_interest * 3 + x.n_lifestyle + x.is_related::integer
        + case when x.tier = 'niche' and x.n_interest > 0 then 1.5 else 0 end
        + x.for_recipient::integer * 2 + x.n_style * 2 + x.n_occasion + x.fit
        + 1.5 * greatest(0, 1 - abs(x.price_pln - (f.range_low + f.max_price) / 2)
                                / (greatest(1, (f.max_price - f.range_low) / 2) * 1.6)) as score,
      coalesce(c.n_recipient, 0) * 1000 + coalesce(c.n, 0) as popularity,
      x.tier
    from counted x
    cross join f
    left join popular c on c.product_id = x.id
  ),
  -- Variety inside the 200: a few per shop and category, so one big shop cannot fill the list.
  quoted as (
    select s.*,
      row_number() over (partition by s.matched, s.category, s.shop order by s.is_direct, s.below_range, s.score desc, s.tie) as in_shop,
      row_number() over (partition by s.matched, s.category order by s.is_direct, s.below_range, s.score desc, s.tie) as in_category
    from scored s
  ),
  chosen as (
    select q.id, q.tier,
      row_number() over (
        order by (not q.matched), (q.in_shop > 6), (q.in_category > 60), q.is_direct, q.below_range,
                 case when q.matched then 0 else q.popularity end desc, q.score desc, q.tie
      ) as position
    from quoted q
    order by position
    limit (select max_rows from f)
  )
  select p.id, p.name, p.price_pln, p.merchant, p.category, p.tags, p.recipients, p.gift_types, p.lifestyles,
         p.network, p.status, p.affiliate_url, p.rec_tags, p.age_min, p.age_max, p.gender, p.tagged_at,
         coalesce(c.n, 0) as clicks_30d,
         x.tier as shop_tier,
         coalesce(c.n_recipient, 0) as clicks_recipient_30d,
         coalesce(st.impressions, 0) as impressions,
         coalesce(st.clicks, 0) as stat_clicks,
         coalesce(st.up, 0) as thumbs_up,
         coalesce(st.down, 0) as thumbs_down
  from chosen x
  join public.products p on p.id = x.id
  left join popular c on c.product_id = p.id
  left join public.product_stats st on st.product_id = p.id
  order by x.position;
$$;

revoke execute on function public.recommend_candidates(jsonb) from public, anon, authenticated;
grant execute on function public.recommend_candidates(jsonb) to service_role;
