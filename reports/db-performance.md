# Wydajność bazy na ścieżce rekomendacji (2026-12-07)

## Stan

| Co | Stan |
| --- | --- |
| Indeks `products (status, price_pln) where in_stock` | **założony na produkcji** (`CONCURRENTLY`, poprawny) |
| Funkcje `recommend_pool` (szybsza) i `recommend_candidates` (max 200) | w migracji, **NIE zastosowane na produkcji** |
| Cache 10 min, N+1, ranking przekazywany do SQL, `npm run load:test` | w kodzie na gałęzi `db-performance` |
| Pomiar „po zmianach” i porównanie jakości top 5 | **nie zrobione** (wymagają migracji) |

Zastosowanie migracji funkcji zostało zablokowane przez tryb automatyczny narzędzia (zmiana na produkcji). Trzeba ją
wkleić w SQL Editor Supabase albo zezwolić na nią: `supabase/migrations/20261207010000_recommend_performance.sql`.
Bez migracji kod działa dalej na starej funkcji (przełącza się na nią, gdy `recommend_candidates` nie istnieje), więc
sam merge niczego nie psuje, ale też nie rozwiązuje problemu (pomaga tylko cache).

## 1. Pomiary (produkcja: 10 257 produktów, 10 026 w sprzedaży, 90 aktywnych sklepów, baza 33 MB)

| Zapytanie | Czas w bazie | Wiersze | Indeksy / uwagi |
| --- | --- | --- | --- |
| `recommend_pool` obecne, 56–200 zł, 2 tagi | 239 ms | 1358 (ok. 995 KB JSON) | `products_price_pln_idx`; ok. 150 ms to dopasowanie sklepu: 3525 produktów × 93 domeny; sortowanie przez pliki tymczasowe |
| `recommend_pool` obecne, to samo + świeżość 3 dni | 857–1641 ms (2 próby) | 1318 | jedno zapytanie bez ruchu; limit czasu to 8 s |
| `recommend_pool` obecne z limitem 200 | 144 ms | 200 (135 KB) | |
| `recommend_pool` nowe (treść zmierzona jako zwykły SELECT) | **62 ms** | 1358, identyczny wynik | `products_status_price_idx` |
| `recommend_candidates` (jw.) | **71 ms** razem z JSON | 200 (283 KB) | filtry i wstępny ranking w SQL |
| `getByIds` (10 produktów; płatna i darmowa ścieżka) | 24 ms | 10 | `products_pkey` |

`score.ts` i płatne wyszukiwanie (`db-search.ts`) czytają produkty tylko tymi dwoma zapytaniami (pula + `getByIds`).

## 2. Max 200 kandydatów

`recommend_candidates(filters jsonb)`: twarde filtry (budżet, status, świeżość, wiek, płeć, wykluczone tematy i
produkty), wstępna punktacja o wagach jak w `score.ts`, limit na sklep i kategorię (żeby pula była różnorodna),
najwyżej 200 wierszy. Dokładna punktacja zostaje w TypeScript. Prowizja nie bierze udziału.

## 3. Indeksy

Brakował tylko `(status, price)`. Reszta była: GIN na `tags` i `rec_tags` (kolumny `style_tags` nie ma, style są w
`rec_tags`), `shop_domain` (kolumny `shop_id` nie ma), `product_stats.product_id` jako klucz główny.

## 4. Połączenia i N+1

- Serwer nie łączy się z Postgresem bezpośrednio: używa `supabase-js` po HTTPS (PostgREST), który ma własną pulę.
  Port transakcyjny poolera (6543) nie ma tu zastosowania i nic nie trzeba przestawiać.
- Klient jest jeden na instancję (singleton w `lib/services/impl/supabase.ts`). Funkcja brzegowa `run-search`
  tworzy klienta na żądanie.
- Jedyne znalezione N+1: panel „uczenie” w `/admin` (osobny SELECT na każdy wynik), zastąpione jednym `getByIds`.

## 5. Cache

Pula dla tej samej kombinacji filtrów jest trzymana 10 minut w pamięci instancji (max 100 wpisów), równoległe
zapytania czekają na jedno wykonanie. Ograniczenie: funkcje na Netlify mają osobną pamięć i bywają zimne, więc cache
pomaga w szczycie na rozgrzanych instancjach, nie zawsze. Tabeli cache nie dodawałem.

## 6. Test obciążenia

`npm run load:test`: 30 quizów algo + 5 płatnych naraz, domyślnie 3 serie, tylko odczyt (nie powstaje żaden wiersz),
bez AI i bez sprawdzania linków sklepów. Błąd, gdy p95 algo ≥ 1500 ms lub cokolwiek się nie uda.

Stan **przed** zmianami (2 serie na produkcji):

| Ścieżka | n | p50 | p95 | max | błędy |
| --- | --- | --- | --- | --- | --- |
| algo | 60 | 35,4 s | 40,4 s | 125 s | 31 |
| płatna | 10 | 35,2 s | 38,4 s | | 1 |

Błędy: 31 × przekroczony limit czasu (57014), 1 × nieznany. Problem odtworzony. Ten przebieg przez kilka minut
obciążał produkcję; po nim baza działała normalnie. Nie należy go powtarzać przed zastosowaniem migracji.

Stan **po** zmianach: brak pomiaru. Cel (p95 < 1,5 s, zero timeoutów) nie jest potwierdzony.

## 7. Czy darmowy plan wystarczy na ok. 1 000 wizyt dziennie?

Plan Free (Nano): współdzielony procesor, do 0,5 GB RAM, 60 połączeń, 500 MB bazy, 5 GB transferu miesięcznie
(+ 5 GB z cache), projekt może zostać wstrzymany.

- **Rozmiar bazy**: 33 MB, duży zapas.
- **Transfer to pierwszy limit.** Dziś jeden quiz pobiera ok. 1 MB (rozmiar JSON przed kompresją; faktyczny transfer
  może być mniejszy, nie sprawdziłem). Przy 500 quizach dziennie to ok. 15 GB miesięcznie. Z 200 kandydatami
  (135–280 KB) ok. 2–4 GB przy 500 quizach i 4–8 GB przy 1000, czyli na styk albo powyżej.
- **Szczyty**: średni ruch 1000 wizyt dziennie jest mały, ale 30 zapytań naraz na współdzielonym procesorze może nie
  zmieścić się w 1,5 s nawet po zmianach.

Wniosek (szacunek, do potwierdzenia testem po migracji): na spokojny ruch po migracji darmowy plan może wystarczyć;
na kampanię albo szczyt świąteczny lepiej przejść na Pro (25 USD/mies., w tym 10 USD kredytu na compute, 250 GB
transferu, bez wstrzymywania) z compute Micro (ok. 10 USD, 1 GB), a jeśli test nadal pokaże p95 powyżej celu, Small
(ok. 15 USD, 2 GB). Zmiana rozmiaru to krótka przerwa (zwykle poniżej 2 minut).

## Po zastosowaniu migracji

1. `npm run load:test` i wpisać wyniki w punkcie 6.
2. Porównać top 5 z 200 kandydatów z top 5 z pełnej puli (jakość dopasowania nie jest jeszcze sprawdzona).

## Uwaga przed scaleniem

Gałąź `better-matching` zmienia te same pliki (`score.ts`, warstwa bazy, `db-search.ts`, `pool-topup.ts`,
`package.json`, testy), więc będą konflikty. Po scaleniu `recommend_candidates` trzeba uzupełnić o style wynikające
z `gift_for`, które dodaje tamta gałąź.
