-- Description words the free path's dictionary (lib/recommend/keywords.ts) did not recognize, with a counter, so the
-- dictionary can grow from real queries. Only single lowercase words without digits, max 50 characters, never
-- capitalized words (possible names); at most 5 per description. No link to a result, a device or an IP.
create table if not exists public.unknown_keywords (
  word       text        primary key check (char_length(word) between 3 and 50 and word ~ '^[a-z-]+$'),
  count      integer     not null default 1 check (count > 0),
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now()
);

alter table public.unknown_keywords enable row level security;
revoke all on table public.unknown_keywords from anon, authenticated;

create or replace function public.record_unknown_keywords(p_words text[])
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.unknown_keywords as u (word)
  select distinct w from unnest(coalesce(p_words, '{}'::text[])) as w
  where char_length(w) between 3 and 50 and w ~ '^[a-z-]+$'
  limit 5
  on conflict (word) do update set count = u.count + 1, last_seen = now();
$$;

revoke execute on function public.record_unknown_keywords(text[]) from public, anon, authenticated;
grant execute on function public.record_unknown_keywords(text[]) to service_role;
