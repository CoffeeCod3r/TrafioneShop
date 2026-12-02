-- Exact AI cost per usage row. Haiku 5.5 bills a request at 5x when its prompt exceeds 100K tokens, and cache
-- reads / writes at 0.1x / 1.25x, so the cost can only be computed per request (lib/ai/cost.ts messageCostUsd)
-- and is stored here as the sum for the row. Older rows stay null and use the old estimate.
alter table public.ai_usage
  add column if not exists cost_usd numeric(12, 6) check (cost_usd is null or cost_usd >= 0);
