# Katalog bez AI: jak to uruchomić

Produkty zbieramy z `sitemap.xml` i danych JSON-LD sklepów, tagujemy regułami, a płatne wyszukiwanie przeszukuje naszą
własną bazę. AI zostaje tylko do zdjęcia/opisu osoby (ścieżka `ai_pick`) i do 3 dedykacji. Pobieranie stron sklepów działa
wyłącznie w GitHub Actions (workflow **Katalog**, `.github/workflows/catalog.yml`).

## 1. Jednorazowa konfiguracja

1. **Migracja bazy.** Zastosuj `supabase/migrations/20261203000000_catalog_crawl.sql` (Supabase: `supabase db push` albo SQL Editor).
2. **Sekrety w GitHubie** (strona repozytorium → *Settings* → *Secrets and variables* → *Actions* → *New repository secret*):
   - `SUPABASE_URL` (adres projektu, np. `https://xxxx.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY` (klucz *service_role*, Supabase → *Project Settings* → *API*)

   Nie wpisuj ich nigdzie indziej: nie trafiają do kodu ani do logów. Zmienne opcjonalne (zakładka *Variables*):
   `CRAWL_PER_SHOP` (120), `CRAWL_MAX_MINUTES` (15), `VERIFY_MAX_MINUTES` (8).
3. **Netlify** (aplikacja): `PAID_WEB_SEARCH` ma domyślnie wartość `true` (płatne wyszukiwanie nadal używa AI z internetem),
   żeby scalenie crawlera nie zmieniło działającej oferty, zanim baza się zapełni. Dopiero po pierwszym crawlu i
   `npm run eval:paid` ustaw w Netlify `PAID_WEB_SEARCH=false` (płatne wyszukiwanie przeszukuje wtedy naszą bazę).
4. **Pierwszy przebieg** (z komputera lub telefonu, patrz niżej): krok `probe`, potem `crawl`, `tag`, `verify`, `coverage`.
   Przeczytaj raport `probe` (sklep | tier | crawl_rate | powód) w podsumowaniu przebiegu i popraw `seeds/shops.ts`.
5. Po pierwszym crawlu uruchom lokalnie `npm run eval:paid` (8 person na prawdziwej bazie).

## 2. Uruchomienie z telefonu

1. Aplikacja **GitHub** → repozytorium → zakładka **Actions**.
2. Wybierz workflow **Katalog** → **Run workflow**.
3. Wybierz krok (`all`, `probe`, `crawl`, `tag`, `verify`, `coverage`) i opcjonalnie limit
   (przy `crawl`: stron na sklep; przy `tag` i `verify`: liczba produktów) → **Run workflow**.
4. Wynik: wejdź w przebieg → **Summary** (dodane, zaktualizowane, odrzucone produkty, sklepy z błędami, zużyte minuty).

## 3. Co robi harmonogram

Codziennie o 02:00 UTC: `catalog:crawl` → `catalog:tag:rules` → `catalog:verify --only-stale`. W niedziele dodatkowo
`shops:probe` (na początku) i `coverage:report` (na końcu). Budżet: ok. 20 minut na przebieg, czyli około 600 minut miesięcznie
(limit planu darmowego to 2000, cel: poniżej 900).

## 4. Polecenia (każde działa też lokalnie, jeśli ustawisz klucze Supabase w `.env.local`)

| Polecenie | Co robi |
| --- | --- |
| `npm run shops:seed` | kopiuje `seeds/shops.ts` do `allowed_shops` (nowe sklepy są nieaktywne do czasu probe) |
| `npm run shops:probe` | robots.txt, sitemap, wzorzec adresów, 5 stron próbnych; ustawia `crawl_ok` |
| `npm run catalog:crawl` | pobiera strony produktów (bez AI), kontynuuje od `crawl_cursor` |
| `npm run catalog:tag:rules` | tagi regułami (`--all` = od nowa, po zmianie mapy kategorii) |
| `npm run catalog:verify -- --only-stale` | sprawdza linki i ceny produktów starszych niż 3 dni |
| `npm run coverage:report` | luki: zainteresowanie × budżet × odbiorca, propozycje sklepów |
| `npm run eval:paid` | 8 person: czy płatne wyszukiwanie dałoby 10 produktów z 5 sklepów |
| `npm run test:crawl`, `test:rules`, `test:paid` | testy na fixturach (bez sieci) |

## 5. Gdy czegoś brakuje

- **Produkty bez tagu** (status `pending`): raport `catalog:tag:rules` wypisuje najczęstsze kategorie bez przypisania.
  Dopisz je w `lib/catalog/category-map.ts` i uruchom `npm run catalog:tag:rules -- --all`.
- **Za mało produktów dla zainteresowania**: `coverage:report` pokazuje braki i *proponuje* sklepy (z `SHOP_CANDIDATES`
  w `seeds/shops.ts`). Niczego nie dopisuje sam.
- **Sklep blokuje** (403/429): crawler przerywa ten sklep na ten przebieg i zapisuje to w podsumowaniu.
