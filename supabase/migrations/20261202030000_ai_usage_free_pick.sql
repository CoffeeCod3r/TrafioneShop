-- The free "ai_pick" path (lib/ai/free-pick.ts): one Haiku call choosing 5 of the algorithm's candidates.
alter table public.ai_usage drop constraint if exists ai_usage_step_check;
alter table public.ai_usage
  add constraint ai_usage_step_check
  check (step in ('profile', 'picks', 'web_search', 'dedications', 'free_web_search', 'catalog_build', 'catalog_tag', 'free_pick'));
