-- Recommendation tags for the free "algorithm first" path (lib/recommend/*).
-- products.tags (text[]) stays as it is (catalog, feeds, warm-up); the new structured set lives in rec_tags:
--   { "recipients": [...], "interests": [...], "styles": [...], "occasions": [...] }
-- with values only from lib/recommend/taxonomy.ts. Written once per product by `npm run catalog:tag`
-- (rules first, then Claude through Message Batches); tagged_at null = not tagged yet.
alter table public.products
  add column if not exists rec_tags  jsonb       not null default '{}'::jsonb,
  add column if not exists age_min   integer     check (age_min is null or (age_min between 0 and 120)),
  add column if not exists age_max   integer     check (age_max is null or (age_max between 0 and 120)),
  add column if not exists gender    text        not null default 'any' check (gender in ('any', 'f', 'm')),
  add column if not exists tagged_at timestamptz;

create index if not exists products_rec_tags_gin_idx on public.products using gin (rec_tags jsonb_path_ops);
create index if not exists products_untagged_idx on public.products (id) where tagged_at is null;
