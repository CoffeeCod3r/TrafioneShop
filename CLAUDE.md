# Prezentoskop (TrafioneShop)

Polish, mobile-first website that picks gifts in 60 seconds. The user answers 6 questions
about the recipient and can optionally add a photo of them.

## Business model
- FREE (default `FREE_ENGINE=algo`, `SOURCE_MODE=catalog` since 2026-12-04 when WebePartners/Awin accepted the site):
  the algorithm takes catalog products first (partner feeds, price comparison: network ≠ `direct`) and products found
  on the internet (`direct`) only when the catalog has too few matches (`preferCatalog` in `lib/recommend/score.ts`;
  ranking stays neutral, the commission never enters it). Label "Z naszych sklepów partnerskich" only when every shown
  product is a partner one. Feed products store our category from their tags (`lib/catalog/pool-category.ts`; the raw
  feed category goes to `crawl_category`). Partner shops are in `allowed_shops` with `has_affiliate` + `deeplink_template`
  (`{url}` Awin, `{url_b64}` WebePartners): `/go` and `/go/w` turn plain addresses in them into partner links.
  The quiz budget is a HARD upper limit everywhere ("do 50 zł" = at most 50.00 zł). The range is 40–100% of it and
  widens downwards only (-15%, -30%, then any cheaper); the result page then shows a notice (`budgetNotice`).
  On the `ai_pick` path the AI choice is then made diverse (`enforceDiversity`): max 2 products per shop and min 3
  categories in the top 5, free places filled from the algorithm ranking.
  Older modes, `SOURCE_MODE` (env):
  - `web` (until 2026-12-04): the AI searches trusted Polish shops with the same
    web search as the paid one (`lib/search/core.ts`, prompt C with a product count): exactly 5 verified products,
    web_search max 4, web_fetch max 6. Label: "Wybrane przez AI z polskich sklepów". It runs in the background
    (Supabase Edge Function `supabase/functions/run-search`, `npm run edge:deploy`); the result starts as
    `search_status='searching'` and the page polls `/api/results/[id]/status` every 3 s.
    Cost guards: result memory (salted hash of the quiz answers, never the photo; the same quiz within 24 h gets
    the ready products), `DAILY_AI_BUDGET_PLN` (from `ai_usage`; above it free results use the catalog path with
    prompts A and B, paid searches go on), max 3 free web searches per day per device (cookie `dv`) and per IP.
    Every verified product is saved to `products` (`network='direct'`, `commission_rate=0`, no shop photos).
  - `catalog`: the AI picks 5 gifts from our catalog of partner shops (affiliate links, we earn a commission).
    Label: "Z naszych sklepów partnerskich".
  All outbound links go through `/go` with a click source: `free-web`, `paid-web`, `catalog` (or `share`).
- PAID: "Więcej propozycji" (10 gifts instead of 5, plus 3 dedications), two offers (lib/offers.ts): one search for 4.99 PLN, or a pack of
  10 searches for 10 recipients (14.99 PLN; offer id `pack10`; the old pack of 8 is legacy and only kept for
  purchases already made; an offer may get a promo price via `promoGrosze` + `PROMO_ENDS_AT`, today none has).
  The server decides the price and rejects a checkout whose expected price changed. Stripe prices
  are inline (`price_data`), there are no Stripe Price IDs. The pack is held by a cookie / pack link, no accounts.
  `PAID_WEB_SEARCH=false` (NOT the default until the first crawl and `npm run eval:paid`: the code default is `true`): the paid search is a deeper search of OUR database (`lib/search/db-search.ts`,
  NO web search, runs in the app via `dispatchSearch`): 10 different products, no repeat of the free 5 (id, normalized
  URL, name), from at least 5 shops, all with `last_check_at` < 3 days, inside the budget, a finer score than the free
  one (budget, recipient, age, style, occasion, description via the dictionary, photo-derived tags stored with the
  result), a quick GET of the 10 links before showing (dead/sold-out/over-budget ones are replaced and written back to
  the pool). Fewer than 10 (or < 5 shops): the same refund path as before (single = Stripe refund, products found stay
  visible for free; pack = the credit goes back). Dedications: ONE Haiku call without tools (max_tokens 400), templates
  (`lib/search/dedication-templates.ts`) on error or when `DAILY_AI_BUDGET_PLN` is used up. The offer wording is
  "rozszerzone wyszukiwanie w [N] sprawdzonych produktach z [M] polskich sklepów", numbers from the database
  (`catalog_stats()`, `lib/catalog/claim.ts`). `PAID_WEB_SEARCH=true` brings back the AI web search (`lib/search/core.ts`,
  web_search max 6 = `PAID_SEARCH_MAX_SEARCHES`, web_fetch max 15, pool top-up of `lib/search/pool-topup.ts`).
  `allowed_shops.web_search=false` keeps a shop that blocks fetches (empik.com) out of the AI web search while its links still work.

- Catalog WITHOUT AI (`lib/crawl`, `lib/catalog`, `seeds/shops.ts`; workflow `.github/workflows/catalog.yml`, daily 02:00 UTC):
  1. `npm run shops:seed` copies `seeds/shops.ts` (~70 shops, tiers general/category/niche) into `allowed_shops` (new shops start
     inactive); `npm run shops:probe` (Sundays) checks robots.txt, sitemap, product URL pattern and 5 sample pages: `crawl_ok` =
     at least 4 of 5 pages with a price in JSON-LD/meta, then the shop is activated.
  2. `npm run catalog:crawl` (ZERO AI): product URLs from the sitemap, max `CRAWL_PER_SHOP` (120) pages per shop per run, progress in
     `allowed_shops.crawl_cursor`, JSON-LD (Product/Offer/AggregateOffer/BreadcrumbList) then meta fallback, rejects: no price,
     currency != PLN, unavailable, > 1000 PLN, adult/alcohol/tobacco/weapon. 1 request/s per domain (more with Crawl-delay), max 4 domains at
     once, honest User-Agent `PrezentoskopBot (+https://prezentoskop.pl/kontakt)`, robots.txt respected, 8 s timeout, 429/403 stops the shop for the run.
     Upsert to `products` (`source='crawl'`, `network='direct'`, `commission_rate=0`, `status='active'`, no shop photo), dedup by normalized URL and (shop + name).
  3. `npm run catalog:tag:rules` (ZERO AI): `lib/catalog/category-map.ts` (shop category phrase -> tags; EDIT it when the report lists
     unassigned categories) + `lib/catalog/name-keywords.ts` + the description dictionary on the name; recipient/gender/age from phrases.
     No interest tag -> `status='pending'`.
  4. `npm run catalog:verify -- --only-stale` (links and prices), `npm run coverage:report` (Sundays; interest x budget x recipient, >= 3 shops per
     interest, >= 8 products per cell, >= 1500 active; only PROPOSES shops). Every step writes a row to `catalog_runs` and to the job summary.
  The nightly AI top-up (`nightly-catalog.yml`) has no schedule any more (manual only). Tests: `npm run test:crawl`, `test:rules`, `test:paid`;
  `npm run eval:paid` (8 personas on the real database, run it after the first crawl).

- `PAYMENTS_ENABLED` (default false): when false, paid offers are replaced by "Więcej propozycji – już wkrótce" and `/api/checkout` returns 403. An admin logged in at /admin can still pay (for tests).

## Product cards and catalog check
- ONE product card (`components/products/product-card.tsx`) for free results, paid results and guides; data comes
  through the adapters in `components/products/adapters.ts`. A feed photo is shown only for network ≠ `direct`
  (and not `demo`); everything found on the web shows the category illustration (`lib/illustrations.ts`, the only
  category → picture mapping, files in `public/illustrations`). Shop photos are never fetched, stored or shown.
  Unavailable products (or ones now above the result's budget) are never shown: replaced, else left out.
- Product pool (`products.status`: active | pending | out_of_stock | broken; a DB trigger keeps `in_stock` =
  status in (active, pending); `source`: catalog_build | feed | web_search | manual). View `pool_coverage`:
  active products checked in 7 days per category x price band x recipient, healthy at 8.
  `POOL_STRICT=true` makes free results use only active products checked within 7 days (off until the pool is checked).
- Pool check (code in `lib/catalog-check/*`, NO AI, never writes to `ai_usage`): own honest User-Agent (never a
  browser one), robots.txt, max 5 requests at once, max 1 request/s per domain, 8 s timeout, max 3 redirects. Checks
  the product's own page, never an affiliate link. 404/410/redirect home/listing/other domain/timeout/5xx: +1 fail,
  broken after 2; sold out: out_of_stock at once; blocked (401/403/429, CAPTCHA redirect): unchanged, and after 3
  blocks in a row the domain is left alone for the rest of the run (one product at a time per domain). Never solve or
  bypass a CAPTCHA. Per-domain rules in `lib/catalog-check/domains.ts`: Ceneo (products added by hand, no feed exists)
  1 request per 15 s, max 60 per run, back off at the first block; a Ceneo check stays valid 21 days
  (`FRESH_DAYS_BY_NETWORK`, also in the view `pool_coverage`). The AI top-up waits until no product is unchecked.
  `npm run catalog:verify` (`--limit N`, `--only-stale`, `--dry-run`).
- Nightly (GitHub Actions `.github/workflows/nightly-catalog.yml`, `npm run catalog:nightly`): verify up to 400 stale
  products, then AI top-up of up to 10 thin pool cells (web_search max_uses 2, NO web_fetch) and tags, hard limit
  `NIGHTLY_AI_BUDGET_USD` (0.30). Rule for this top-up: a proposed product is saved only after OUR code opened its
  page (domain in `allowed_shops`, robots.txt, price from JSON-LD/meta inside the cell's band) - this replaces the
  web_fetch proof. Report in `catalog_check_runs` (kind nightly). Admin: tile "Pula". Tests: `npm run test:pool`,
  `npm run test:catalog`, `npm run test:cards`. The Supabase cron of the Edge Function `check-links` is removed.

- Warm-up (`npm run catalog:warmup`, `--check`, `--dry-run`; combos in `lib/catalog/warmup-combos.ts`, logic in
  `lib/catalog/warmup.ts`): common quiz combinations (recipient + budget + one interest) scored with the catalog
  path's filters and ranking, NO AI; healthy = >=15 candidates and a top 5 from >=3 categories. Counted products:
  status active, plus Webepartners feed products before their first check (Ceneo only after a check). Gaps: page
  check first, then max 2 AI rounds per combo (template queries, web_search only, code-verified pages), limit
  `WARMUP_AI_BUDGET_USD` (2.00). Ready top 5 in `warm_results` (24 h), refreshed nightly (step `warm`).
- Warm path in `/api/analyze`: no photo, no description, no "what they already have", and recipient + budget + one
  interest match a healthy `warm_results` row -> the ready top 5 at once, with NO AI call at all (no profile either);
  `free_source='warm'`, label "Sprawdzone produkty z polskich sklepów" and the affiliate notice always shown.
  Tests: `npm run test:warmup`.

- Partner feeds (`npm run import:feed`, `--dry-run`, `--shop <name>`; weekly GitHub Actions
  `.github/workflows/feeds-import.yml`, also on changes to `lib/feeds/shops.ts`): shops, feed ids and per-shop
  selection rules in `lib/feeds/shops.ts` (Awin key only in `AWIN_API_KEY`, never in the file). A feed is never
  imported whole (`lib/feeds/curation.ts`): 40–500 PLN, in stock, global exclusions (kids, christening, erotic,
  spare parts, supplements…) plus the shop's own, at least one quiz tag, colour/size variants collapsed, then a
  spread over tags and prices up to the shop's `quota` (target size, products already stored count; no shop above
  ~15% of the catalog). Stored products only get price/link/stock refreshed (never our tags); products that left a
  shop's feed go out of stock, scoped to that shop's id prefix (`<merchant id>:`). The commission plays no part.
  Tests: `npm run test:feeds`.

## Database performance (reports/db-performance.md)
- The recommendation pool is the SQL function `recommend_candidates` (at most 200 rows: hard filters and a coarse
  ranking mirroring the weights of `lib/recommend/score.ts`, so change both together; fallback `recommend_pool` when
  the function is missing; migration `20261207010000_recommend_performance.sql`). Cached 10 min per server instance
  (`lib/services/impl/pool-cache.ts`). `npm run load:test` is read-only and runs against the real database.

## Recipients, children and saving results
- Quiz recipients and age groups: `lib/quiz/family.ts` (old codes girlfriend/boyfriend/boss are mapped; product
  recipient codes did not change). Gifts for children go through the HARD filter `lib/recommend/child-safety.ts`
  on every path; no photo is taken for a child or teenager. Tests `npm run test:family`, check `npm run eval:family`.
- "Zapisz prezenty": e-mail (`lib/save`, `/api/results/[id]/email`; 5 per IP per hour, 3 per result; the address is
  stored only with the reminder box ticked, logs carry its hash) and PDF (print view `/wynik/[id]/pdf`). Shop links
  only through `/go`; pictures: feed photo or PNG illustration (`public/illustrations/png`). Tests `npm run test:save`.

## Security (see SECURITY_AUDIT.md)
- The repository is PUBLIC: never put real values in `.env.example` or any tracked file.
- `proxy.ts` guards `/admin` and `/api/admin/*` (session 401, same Origin for non-GET 403); every admin route also checks
  on its own. Session cookie (httpOnly, Secure, SameSite=Strict, 12 h) signed with HMAC; the key always includes the
  SHA-256 of `ADMIN_PASSWORD` (plus `ADMIN_SESSION_SECRET` when set), so changing the password logs everyone out.
- Admin login brute-force guard (`lib/admin/login.ts`, rows in `rate_limits` with salted IP hashes): max 5 FAILED tries
  per IP per 15-min window (then 429 "Za dużo prób, spróbuj za 15 minut", a correct password included, until the window
  ends; success clears the IP's counter); max 30 failed tries per hour from all IPs, then the login is locked for
  everyone for 1 h; every failed answer takes >= 1 s; Turnstile (action `admin_login`) is verified BEFORE the password
  (missing token 400); password compared with `timingSafeEqual` on SHA-256 of both values. Each failure logs
  `admin_login_failed` (IP hash, time, never the typed password); 10+ failures in an hour send ONE e-mail per hour to
  `ADMIN_ALERT_EMAIL`. In production an `ADMIN_PASSWORD` shorter than 24 characters disables the login (warning
  `admin_login_weak_password`). /admin is noindex and excluded in robots.txt and the sitemap. Tests: `npm run test:admin-login` (CI).
- `/go` redirects only to stored URLs on https hosts in `allowed_shops` or affiliate networks (`lib/outbound.ts`,
  `AFFILIATE_NETWORK_DOMAINS`). Server-side page fetches go through `lib/net-guard.ts` (no private hosts, https only).
- Internal endpoints compare `CRON_SECRET` with `lib/secret.ts` (timing-safe), 401 when missing.
- Headers (`next.config.ts`): HSTS 2 years with `includeSubDomains; preload` (every subdomain must serve https),
  `Cross-Origin-Opener-Policy: same-origin-allow-popups`, and an ENFORCED CSP (`CSP_ENFORCE=false` + rebuild switches
  back to Report-Only). `script-src` has `'unsafe-inline'` (inline Next.js scripts; nonces would make static/PPR pages
  dynamic) and never `'unsafe-eval'` outside `next dev`; `instrumentation-client.ts` sets Zod `jitless` so the browser
  code does not try `eval`. A new external script, iframe or API host called from the browser must be added to the
  policy. No violation reports are collected: check in the browser console.
- Tests: `npm run test:security` (CI); with `BASE_URL=…` also HTTP checks against a running app.
- Test data: `results`, `purchases`, `clicks`, `ai_usage` have `is_test` (set on insert by `isTestTraffic()` in `lib/mode.ts`:
  MOCK_MODE, not the production deployment, a Stripe `_test_` key, or `TEST_RUN=1`); `/admin` statistics count only real rows,
  the daily AI budget counts all. `npm run db:backup` (CSV in git-ignored `backups/`), `npm run db:cleanup-test` (dry-run;
  `--confirm` deletes test rows, never `cs_live_` purchases; `ai_usage` rows are only flagged, never deleted).

## Stack
- Next.js (App Router) + TypeScript + Tailwind + shadcn/ui
- Supabase (Postgres)
- Anthropic SDK, model `claude-haiku-5-5` (paid search: `web_search` and `web_fetch` tools)
- Zod
- Stripe Checkout (BLIK + card, PLN; refunds via Stripe Refunds)
- Cloudflare Turnstile
- Resend
- PostHog
- Hosting: Vercel

## Rules (always follow)
- UI text in Polish; code, identifiers and comments in English.
- API keys only on the server (route handlers, server actions). Never in client code
  and never in `NEXT_PUBLIC_*` env vars.
- User photos are NEVER stored: not in the database, not on disk, not in logs,
  not in analytics (PostHog, Vercel logs, error reporting). Process in memory only.
  The photo never goes to the paid search, only the finished style profile does.
- Free tier, `SOURCE_MODE=catalog` (and the budget/limit fallback): the AI returns only product IDs from the list we pass to it.
- Free tier, `SOURCE_MODE=web`: same rule as the paid tier (domain in `allowed_shops` + page opened with `web_fetch`).
- Paid tier, `PAID_WEB_SEARCH=false` (NOT the default until the first crawl and `npm run eval:paid`: the code default is `true`): only products of our own database (domain in `allowed_shops`, page checked
  within 3 days); the AI writes nothing but the dedications. With `PAID_WEB_SEARCH=true`: accept only links whose domain is in
  the `allowed_shops` table AND that the AI actually opened with `web_fetch` in this run. Verify this server-side from the
  tool-use blocks in the response, never from the AI's own claims.
- The catalog crawl, the rule tagging and the link verification use NO AI and no AI key. The crawler never fetches pages
  of a shop that is not in `allowed_shops` with `crawl_ok`, always honors robots.txt, and never stores or shows shop photos.
- Validate every AI response with Zod. On failure retry once, then fall back
  (free: non-AI selection; paid: automatic refund).
- Every AI call has a max_tokens limit; paid search also has a max number of searches/fetches.
  Record usage in the `ai_usage` table.
- Mobile-first: vertical layout, large tap targets, fast loading.
- After every change run typecheck and lint; at the end briefly describe what was done
  and how to test it.
- The commission never influences which products are picked or in what order (we state this on /jak-zarabiamy):
  not in the AI prompts, not in candidate ranking, not in replacements. Do not add it back.
- Do not add libraries outside the stack without asking first.
- Every external service (AI, payments, database, captcha, email) has an interface in
  `lib/services/<name>.ts` and two implementations in `lib/services/impl/`: a real one and
  a demo one. The rest of the code uses only the interface (`getAi()`, `getPayments()`,
  `getRepos()`, `getCaptcha()`, `getEmail()`), never an SDK or an implementation directly.
  `MOCK_MODE` (default `true`) picks the demo implementations. `MOCK_MODE=true` must never
  reach production: the build and the server refuse to start when `VERCEL_ENV=production`.
