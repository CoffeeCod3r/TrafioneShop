# Wydajność bazy na ścieżce rekomendacji (2026-12-07)

## Stan

| Co | Stan |
| --- | --- |
| Indeks `products (status, price_pln) where in_stock` | **na produkcji** (`CONCURRENTLY`) |
| Funkcje `recommend_pool` (szybsza) i `recommend_candidates` (max 200) | **na produkcji** (za zgodą, po teście „przed”) |
| Cache 10 min, N+1, ranking w SQL, `npm run load:test` | na gałęzi `db-performance`, **czeka na merge** |
| Timeouty | **zero** w testach po zmianach |
| Cel p95 < 1,5 s | **nieosiągnięty** dla zimnego szczytu (2,9–3,7 s); 0,4 s z cache |

Nowa `recommend_pool` daje identyczne wiersze w tej samej kolejności co stara (5 przypadków porównanych tuż przed i po
migracji), więc kod z `main` korzysta z niej bez zmian. Dopóki gałąź nie jest scalona, produkcja nadal pobiera pełną
pulę: 35 zapytań naraz to p95 13 s (bez błędów).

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

Stan **po** zmianach (produkcja, 35 naraz):

| Przebieg | algo p50 / p95 | płatna p50 / p95 | błędy |
| --- | --- | --- | --- |
| tylko migracja, kod z `main` (sama pula, 1 seria) | 12,1 s / 13,0 s (pomiar wszystkich 35 zapytań) | | 0 |
| kod z gałęzi, pierwszy test, 1 seria | 3,4 s / 3,7 s | 3,5 s / 3,6 s | 0 |
| kod z gałęzi, seria 1 z drugiego testu (pusty cache) | 2,4 s / 2,9 s | 2,5 s / 2,8 s | 0 |
| serie 2 i 3 (z cache) | 0,3 s / 0,4 s | 0,35 s / 0,4 s | 0 |

Zero timeoutów, ale cel p95 < 1,5 s **nie jest osiągnięty** przy zimnym szczycie. `recommend_candidates` trwa ok. 90 ms
sama, a przy 35 naraz średnio ok. 520 ms: ogranicza procesor planu Nano. Wyniki „z cache” są optymistyczne: test to
jeden proces, a na Netlify równoległe żądania trafiają na różne instancje, więc w praktyce bliżej im do zimnego szczytu.

## Jakość dopasowania: 200 kandydatów vs pełna pula

| | pełna pula | 200 kandydatów |
| --- | --- | --- |
| algo (40 przypadków × 5 losowań): średni wynik top 5 bez losowego składnika | 8,60 | 8,97 |
| algo: produkty w top 5 trafiające w zainteresowania | 4,67 | 4,85 |
| płatna (12 przypadków): średni wynik 10 produktów | 7,18 | 7,31 |

W żadnym przypadku algo wynik nie spadł o więcej niż 0,06; top 5 i 10 płatnych były zawsze pełne. To miara punktacji
algorytmu, nie ocena człowieka ani sędziego AI.

## Druga runda: szybsze `recommend_candidates` (migracja 20261207020000, na produkcji)

Najdroższe było wycinanie adresu sklepu wyrażeniem regularnym (ok. 28 ms ze 117 ms). Teraz `split_part` (ten sam wynik
na wszystkich 10 644 produktach), liczenie tagów tylko dla produktów, które w ogóle je mają, i sortowanie w kolacji "C".

- Wyniki identyczne (te same wiersze w tej samej kolejności) w 6 przypadkach porównanych przed i po.
- Czas zapytania: 38–139 ms → 28–103 ms (24–29% mniej).
- Test obciążenia (35 naraz): pusty cache algo p95 3,2 s, płatne 3,2 s; z cache 0,4–0,6 s; zero błędów.
  Ostatni test przed zmianą dał 5,3 s, wcześniejsze 2,9–3,7 s: rozrzut zimnej serii jest duży, więc zysk w teście
  jest mniej pewny niż w samym zapytaniu.
- Cel p95 < 1,5 s przy zimnym szczycie nadal **nieosiągnięty**. Dalej: większy compute (do sprawdzenia testem) albo
  węższa, wyliczona z góry tabela kandydatów (zmiana schematu).

## 7. Czy darmowy plan wystarczy na ok. 1 000 wizyt dziennie?

Plan Free (Nano): współdzielony procesor, do 0,5 GB RAM, 60 połączeń, 500 MB bazy, 5 GB transferu miesięcznie
(+ 5 GB z cache), projekt może zostać wstrzymany.

- **Rozmiar bazy**: 33 MB, duży zapas.
- **Transfer to pierwszy limit.** Dziś jeden quiz pobiera ok. 1 MB (rozmiar JSON przed kompresją; faktyczny transfer
  może być mniejszy, nie sprawdziłem). Przy 500 quizach dziennie to ok. 15 GB miesięcznie. Z 200 kandydatami
  (135–280 KB) ok. 2–4 GB przy 500 quizach i 4–8 GB przy 1000, czyli na styk albo powyżej.
- **Szczyty**: średni ruch 1000 wizyt dziennie jest mały, ale 30 zapytań naraz na współdzielonym procesorze może nie
  zmieścić się w 1,5 s nawet po zmianach.

Wniosek: na 1 000 wizyt dziennie przy rozłożonym ruchu darmowy plan wystarczy pod względem czasu (po scaleniu gałęzi),
transfer trzeba obserwować. Jeśli mają być szczyty po kilkadziesiąt quizów naraz (kampania, święta), darmowy plan nie
daje p95 < 1,5 s: przejść na Pro (25 USD/mies., w tym 10 USD kredytu na compute, 250 GB transferu, bez wstrzymywania),
zacząć od compute Micro (ok. 10 USD, 1 GB) i powtórzyć `npm run load:test`; jeśli p95 nadal powyżej celu, Small
(ok. 15 USD, 2 GB). Czy Micro wystarczy, nie wiem bez testu. Zmiana rozmiaru to krótka przerwa (zwykle do 2 minut).

## Uwaga przed scaleniem

Gałąź `better-matching` zmienia te same pliki (`score.ts`, warstwa bazy, `db-search.ts`, `pool-topup.ts`,
`package.json`, testy), więc będą konflikty. Po scaleniu `recommend_candidates` trzeba uzupełnić o style wynikające
z `gift_for`, które dodaje tamta gałąź.
