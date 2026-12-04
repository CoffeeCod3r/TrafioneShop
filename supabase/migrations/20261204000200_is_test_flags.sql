-- Test traffic is flagged instead of guessed: results, purchases, clicks and ai_usage get is_test (default false).
-- The app sets it on insert when the traffic is not real (lib/mode.ts isTestTraffic: MOCK_MODE, not the production
-- deployment, a Stripe test key, TEST_RUN=1 in scripts). /admin statistics count only is_test = false.
-- ai_usage rows of tests are kept (real money was spent) and only flagged, so the cost totals stay complete.
alter table public.results   add column if not exists is_test boolean not null default false;
alter table public.purchases add column if not exists is_test boolean not null default false;
alter table public.clicks    add column if not exists is_test boolean not null default false;
alter table public.ai_usage  add column if not exists is_test boolean not null default false;
create index if not exists ai_usage_real_created_idx on public.ai_usage (created_at) where not is_test;
