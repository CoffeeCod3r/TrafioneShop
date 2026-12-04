-- Partner feed products: our category (lib/catalog/pool-category.ts) instead of the raw feed category, which moves to
-- crawl_category. Generated from poolCategoryForTags: the first tag that names a specific category wins, else "inne".
-- New imports already store it (lib/feeds/curation.ts); this fixes the products imported before.
with map(tag, cat) as (
  values
    ('kawa', 'kawa-herbata'),
    ('herbata', 'kawa-herbata'),
    ('gotowanie', 'kuchnia'),
    ('pieczenie', 'kuchnia'),
    ('wino', 'kuchnia'),
    ('piwo', 'kuchnia'),
    ('słodycze', 'kuchnia'),
    ('gry', 'gry'),
    ('planszówki', 'gry'),
    ('puzzle', 'gry'),
    ('książki', 'ksiazki'),
    ('komiksy', 'ksiazki'),
    ('anime', 'hobby'),
    ('filmy', 'muzyka-film'),
    ('muzyka', 'muzyka-film'),
    ('technologia', 'technologia'),
    ('gadżety', 'technologia'),
    ('fotografia', 'technologia'),
    ('smart-home', 'technologia'),
    ('sport', 'sport'),
    ('bieganie', 'sport'),
    ('rower', 'sport'),
    ('fitness', 'sport'),
    ('joga', 'sport'),
    ('góry', 'outdoor'),
    ('turystyka', 'outdoor'),
    ('kemping', 'outdoor'),
    ('wędkarstwo', 'outdoor'),
    ('podróże', 'outdoor'),
    ('dom', 'dom'),
    ('dekoracje', 'dom'),
    ('minimalizm', 'dom'),
    ('ogród', 'dom'),
    ('rośliny', 'dom'),
    ('majsterkowanie', 'hobby'),
    ('narzędzia', 'hobby'),
    ('motoryzacja', 'hobby'),
    ('uroda', 'uroda'),
    ('pielęgnacja', 'uroda'),
    ('perfumy', 'uroda'),
    ('moda', 'uroda'),
    ('biżuteria', 'uroda'),
    ('zegarki', 'uroda'),
    ('torby', 'uroda'),
    ('relaks', 'dom'),
    ('świece', 'dom'),
    ('spa', 'uroda'),
    ('zwierzęta', 'inne'),
    ('psy', 'inne'),
    ('koty', 'inne'),
    ('dzieci', 'gry'),
    ('zabawki', 'gry'),
    ('nauka', 'ksiazki'),
    ('kreatywność', 'kreatywne'),
    ('rysowanie', 'kreatywne'),
    ('rękodzieło', 'kreatywne'),
    ('biuro', 'inne'),
    ('planowanie', 'inne'),
    ('personalizacja', 'inne'),
    ('eko', 'inne'),
    ('humor', 'inne'),
    ('premium', 'inne')
),
computed as (
  select p.id, p.category as raw,
         coalesce((select m.cat from unnest(p.tags) with ordinality t(tag, ord) join map m on m.tag = t.tag
                   where m.cat <> 'inne' order by t.ord limit 1), 'inne') as cat
  from public.products p
  where p.network in ('webepartners', 'awin')
    and (p.category is null or p.category not in ('dom', 'kuchnia', 'kawa-herbata', 'ksiazki', 'gry', 'technologia', 'sport', 'outdoor', 'uroda', 'hobby', 'kreatywne', 'muzyka-film', 'inne'))
)
update public.products p
   set crawl_category = coalesce(p.crawl_category, c.raw),
       category = c.cat
  from computed c
 where p.id = c.id;
