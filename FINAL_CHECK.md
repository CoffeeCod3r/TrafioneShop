# Prezentoskop – końcowa weryfikacja przed startem marketingu

Data: 2026-12-04/05 · gałąź `final-check` (od `main` c801d47) · bez prawdziwych płatności · bez danych osobowych (tylko liczby).

## Jak sprawdzano

- **A (darmowe wyniki):** 12 person × 3 ścieżki (algo, algo_kw, ai_pick) + 3 persony ze zdjęciem testowym (pokój, bez ludzi) = 39 przebiegów.
  Prawdziwa pula produktów, nic nie zapisane w bazie, ok. 18 wywołań Haiku (ułamki grosza).
  Linki: strona produktu każdej ze 100 unikalnych propozycji, uczciwy User-Agent, 1 zapytanie/s na domenę.
- **B (płatne):** wyszukiwanie w bazie (`db-search`) dla tych samych 12 person, z wykluczeniem ich darmowej piątki.
  Webhook i pakiet sprawdzone w trybie demo. `test:paid`, `test:search`, `test:security`, `test:recommend` przechodzą.
- **C (dane):** zapytania SQL do produkcyjnej bazy (tylko odczyt).
- **D (prawo):** produkcyjne strony prawne i informacyjne oraz kod.
- **E (technika):** nagłówki, metryki z przeglądarki na produkcji, konsola, zdarzenia PostHog w kodzie, koszty z `ai_usage`.

## Wyniki

| obszar | wynik | status | co zrobić |
|---|---|---|---|
| A · liczba propozycji | 39/39 przebiegów: dokładnie 5 propozycji | OK | – |
| A · czas | algo / algo_kw: 0,41–1,09 s (cel < 2 s); ai_pick: 2,5–3,8 s, ze zdjęciem do 3,8 s (cel < 8 s) | OK | – |
| A · różnorodność (algo) | algo / algo_kw: 5 kategorii i 3–4 sklepy w każdym wyniku | OK | – |
| A · różnorodność (ai_pick) | ai_pick: w 6 z 15 przebiegów 2–3 kategorie; raz 4 z 5 produktów z jednego sklepu (kosmetyki ze zdjęciem) | UWAGA | Po wyborze AI zastosować ten sam limit (1 na kategorię, 2 na sklep) co w algorytmie, a brakujące miejsca uzupełnić z rankingu. |
| A · budżet | 8 z 39 przebiegów ma 1 produkt powyżej budżetu (+1,6% do +11%, np. 55 zł przy „do 50 zł”), bo pasmo celowo dopuszcza +15% / +30% (`BAND_STRICT`, `BAND_WIDE`) | UWAGA | Decyzja: górna granica = budżet (zalecane przy etykiecie „do X zł”) albo zmiana etykiety na „około X zł”. |
| A · linki | 100 produktów: 84 OK (strona działa, w magazynie), 12 stron bez danych strukturalnych (strona odpowiada, ale nie potwierdza ceny ani dostępności), 4 to adresy `http://` sklepu scyzoryki.net (sprawdzarka bada tylko https); 0 × 404, 0 × wyprzedane | UWAGA | Feedy ze sklepów bez JSON-LD i z adresami http są pokazywane bez sprawdzenia. Rozważyć zamianę `http://` na `https://` przy imporcie feedu. |
| A · uzasadnienia | Pasują do osoby i opisu (np. wędkarz → podbierak, torba; 5 lat → kredki jumbo). Drobiazgi: czekoladki „na Zajączka” na urodziny, kalendarz „dla lekarza” dla szefa | OK | – |
| A · oceny (feedback) | Zapis 204 z `is_test=true` przy ruchu testowym; powód zapisany tylko przy „Nie to”; produkt spoza wyniku → 404; nieznany powód → 400; limit 100 dziennie na IP | OK | – |
| B · 10 propozycji | 12/12 person: 10 produktów, 5–8 sklepów, 0 powtórek z darmowej piątki, 0 ponad budżet (świeżość 3 dni) | OK | – |
| B · zwrot / kredyt | Testy: mniej niż 10 → zwrot (pojedyncze) albo wyszukiwanie wraca do pakietu; znalezione zostają do obejrzenia | OK | – |
| B · dedykacje | 3 dedykacje (Haiku bez narzędzi, szablony przy błędzie lub braku budżetu): testy przechodzą | OK | – |
| B · pakiet | Pakiet: 10 wyszukiwań (po pierwszym zostaje 9). Odświeżenie nie zużywa drugiego wyszukiwania (atomowe `claimPayment` → 409). **Nie ma „Pakietu Święta” ani daty ważności do 31.12**: pakiet „na 10 osób” jest bezterminowy | UWAGA | Jeśli reklama ma mówić o „Pakiecie Święta ważnym do 31.12”, trzeba to zbudować (nazwa + data ważności w regulaminie i w kodzie). Inaczej reklamować „pakiet na 10 osób”. |
| B · webhook | Produkcja: brak podpisu → 400, zły podpis → 400. Demo: ten sam event drugi raz → `duplicate`; druga płatność za ten sam wynik → automatyczny zwrot | OK | – |
| B · PAID_WEB_SEARCH | Teksty na produkcji opisują wyszukiwanie w bazie („ponad 1000 sprawdzonych produktach z 32 polskich sklepów”). Domyślna wartość w kodzie to `true`, a zmiennej w Netlify nie da się stąd odczytać. Ostatnie 7 dni: 1 płatne wyszukiwanie w internecie | BLOKER | Ustawić `PAID_WEB_SEARCH=false` w Netlify (produkcja) i zrobić redeploy. |
| B · teksty oferty | Na stronach: 4,99 zł / 14,99 zł, „10 propozycji zamiast 5”, „3 dedykacje”, „zwrot gdy mniej niż 10”. **Poprawione na tej gałęzi:** nazwa w Stripe („10 prezentów z całego internetu” → „10 propozycji + 3 dedykacje”) i podziękowanie po płatności („szukamy w całym internecie” → „dobieramy 10 kolejnych propozycji i 3 dedykacje”) | OK po scaleniu | Scalić tę gałąź. |
| C · produkty | Aktywne 1910, pending 4770, out_of_stock 93, broken 0, review 0; nigdy niesprawdzone 4365; sprawdzone ponad 7 dni temu 128 | UWAGA | Puścić weryfikację niesprawdzonych (komendy niżej). |
| C · sklepy | 24 sklepy z `crawl_ok` (z 90 aktywnych domen), 21 partnerskich | OK | – |
| C · pokrycie | 532 komórki puli (kategoria × pasmo × odbiorca), 314 poniżej progu 8 | UWAGA | Płatne i darmowe i tak się wypełniają (test 12 person); uzupełniać według `coverage:report`. |
| C · catalog_runs | Ostatnie przebiegi 04.12: crawl partial, tag OK, verify OK. Jeden wiersz crawl od 22:40 ma status `running` (zawieszony, przerwany przebieg) | UWAGA | Do zamknięcia ręcznie albo przy następnym przebiegu; nie blokuje. |
| C · pg_cron | `housekeeping-daily` działa codziennie. `refresh-product-stats` jeszcze się nie uruchomił (pierwsze uruchomienie 05.12 03:15 UTC); `product_stats` ma 121 wierszy z pierwszego przeliczenia | OK | W poniedziałek sprawdzić `cron.job_run_details`. |
| C · GitHub Actions | Nie da się sprawdzić z tej maszyny (`gh` niezalogowany). Konto było zablokowane przez rozliczenia | UWAGA | Jeśli Actions nie startują, puścić katalog ręcznie (komendy niżej). |
| D · dokumenty | Regulamin, polityka prywatności, /jak-zarabiamy, /kontakt, /o-nas: brak placeholderów, dane operatora uzupełnione. `lawyerReviewed=false` (dokumentów nie sprawdził prawnik) | UWAGA | Zalecana kontrola prawnika przed większym budżetem reklamowym. |
| D · ceny i oferta | 4,99 / 14,99 i „10 propozycji + 3 dedykacje, zwrot gdy mniej niż 10” są spójne w regulaminie, /jak-zarabiamy i na wyniku; Stripe po poprawce z tej gałęzi | OK po scaleniu | – |
| D · oznaczenia | Linki `rel="sponsored"`, „Strona może zawierać linki partnerskie” w stopce, notka przy propozycjach partnerskich, opis roli AI w regulaminie, polityce i /o-nas | OK | – |
| D · zdjęcie | Kod: zdjęcie nie trafia do logów, PostHoga, bazy ani pamięci podręcznej wyników (skrót z tagów profilu, nie ze zdjęcia); nie idzie do płatnego wyszukiwania | OK | – |
| D · /jak-zarabiamy vs ranking | Strona: „algorytm nie dostaje informacji o tym, które sklepy są partnerskie”. Kod: `preferCatalog` najpierw bierze produkty z feedów sieci partnerskich (`network ≠ direct`), a produkty z internetu tylko przy braku dopasowań. Prowizja nie wpływa na ranking, ale **status partnera wpływa**, więc zdanie było nieprawdziwe. **Poprawione na tej gałęzi:** strona mówi teraz, że darmowy wynik najpierw sięga do katalogu sklepów partnerskich, a wysokość prowizji nie wpływa na wybór ani kolejność | OK po scaleniu | Scalić tę gałąź. |
| E · Lighthouse | Nie zmierzono: limit API PageSpeed (429). Pomiary z przeglądarki: `/` TTFB 768 ms, LCP 1,65 s, CLS 0, 47 KB; `/quiz` LCP 0,80 s; wynik LCP 1,24 s, 27 KB | UWAGA | Puścić ręcznie pagespeed.web.dev (mobile) dla `/`, `/quiz` i jednego wyniku; cel ≥ 85. |
| E · bezpieczeństwo | Nagłówki bezpieczeństwa obecne; CSP tylko Report-Only. `/admin` → logowanie, `/api/admin/*` → 401 | OK | CSP enforce po starcie (wymaga nonce). |
| E · SEO / błędy | Sitemap (18 adresów), robots OK, własna strona 404, 0 błędów w konsoli na `/`, `/quiz` i wyniku, obrazy z alt, `lang="pl"` | OK | – |
| E · PostHog | Zdarzenia po zgodzie: quiz_started, quiz_step_N, quiz_completed, result_viewed, product_clicked, web_search_viewed (= paywall_view), offer_selected (= checkout_start), web_search_paid (= purchase_success). **Brakowało feedback_vote: dodane na tej gałęzi.** Nazwy różnią się od listy z zadania; nie zmieniałem ich, żeby nie zerwać istniejących lejków | OK po scaleniu | Lejek w PostHogu budować na nazwach z kodu. |
| E · A/B | `ACTIVE_EXPERIMENT = null` (test wyłączony) | OK | – |
| E · koszt AI | 7 dni, prawdziwy ruch: ai_pick ok. 0,0005 USD za wynik; 1 płatne wyszukiwanie w internecie 0,51 USD. `DAILY_AI_BUDGET_PLN` w kodzie domyślnie 30 (wartość w Netlify niewidoczna stąd) | OK | – |
| E · wersja na produkcji | Produkcja ma przyciski ocen z ostatniego commita `main` (c801d47) | OK | Po scaleniu tej gałęzi sprawdzić, czy deploy jest „Published”, a nie „Preview”. |

## Poprawki na gałęzi `final-check`

1. `lib/offers.ts`: nazwa pozycji w Stripe Checkout „Więcej propozycji: 10 propozycji + 3 dedykacje” (bez „z całego internetu”). Cena i logika płatności bez zmian.
2. `app/wynik/[id]/page.tsx`: podziękowanie po płatności bez „szukamy w całym internecie”.
3. `app/jak-zarabiamy/page.tsx`: opis wyboru produktów zgodny z kodem (najpierw katalog partnerów w darmowym wyniku, prowizja bez wpływu).
4. `components/results/product-feedback.tsx`, `lib/analytics/client.ts`: zdarzenie `feedback_vote` z polami `vote` i `reason` (tylko po zgodzie na analitykę, bez identyfikatorów osoby).

Typecheck i lint: bez błędów.

## Ręczne uruchomienie katalogu (gdy GitHub Actions nie działa)

```powershell
npm run catalog:crawl
npm run catalog:tag:rules
npm run catalog:verify -- --only-stale
npm run coverage:report
```

## Werdykt: **NO-GO** (zostaje jeden bloker: `PAID_WEB_SEARCH` w Netlify; po nim i po scaleniu tej gałęzi: GO)

Do zrobienia przed poniedziałkiem:

1. **Netlify**: `PAID_WEB_SEARCH=false` w produkcji, redeploy i jedno płatne wyszukiwanie testowe (ręcznie).
2. **Scalić `final-check`**: nazwa w Stripe, podziękowanie, tekst /jak-zarabiamy, `feedback_vote`. Potem sprawdzić, czy deploy jest opublikowany.
3. **Lighthouse mobile** dla `/`, `/quiz` i wyniku (pagespeed.web.dev), cel ≥ 85.
4. **Oferta w reklamie**: nie obiecywać „Pakietu Święta ważnego do 31.12”, dopóki go nie ma (albo go zbudować), i zdecydować o paśmie budżetu (+15%) przy etykiecie „do X zł”.
