-- One statement on purpose: CREATE INDEX CONCURRENTLY does not lock the table for writes, but cannot run inside a
-- transaction. The other indexes asked for already exist: GIN on products.tags and rec_tags (styles live there),
-- products.shop_domain, and product_stats.product_id (primary key).
create index concurrently if not exists products_status_price_idx on public.products (status, price_pln) where in_stock;
