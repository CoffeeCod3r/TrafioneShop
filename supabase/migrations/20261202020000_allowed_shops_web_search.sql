-- Shops the AI web search must not use (they block automatic page fetches), without cutting their links.
--
-- allowed_shops.active still decides which outbound links /go may open (also for products and paid results found
-- earlier). allowed_shops.web_search decides whether the AI web search may search and fetch the shop: when a shop's
-- product pages answer "url_not_accessible" for the fetch tool, every fetch on it is wasted and the search ends with
-- too few verified products (measured on 2026-12-02: empik.com was behind 5-10 failed fetches in every paid search).
alter table public.allowed_shops
  add column if not exists web_search boolean not null default true;

update public.allowed_shops set web_search = false where domain = 'empik.com';
