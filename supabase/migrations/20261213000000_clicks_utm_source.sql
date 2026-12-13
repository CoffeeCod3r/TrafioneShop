-- utm_source of an outbound click: "email" / "pdf" for links from the saved results, null for clicks on the site.
-- Additive and nullable: the code before this column keeps working, and the new code needs the column to exist
-- (apply this migration before deploying it).
alter table public.clicks add column if not exists utm_source text check (char_length(utm_source) <= 40);
