-- Where a marketing consent was given (e.g. 'results_email' = the reminder box of "Zapisz prezenty").
-- Additive and nullable: the code before this column, and the code without the migration, both keep working.
alter table public.subscribers add column if not exists source text check (char_length(source) <= 40);
