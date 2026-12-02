import type { Metadata } from "next";
import Link from "next/link";

import { CatalogScope } from "@/components/catalog-scope";
import { ContactEmail, LegalPage, OwnerData, Review, Val } from "@/components/legal/legal";
import { LEGAL } from "@/lib/legal-config";
import { arePaymentsEnabled } from "@/lib/payments-gate";

export const metadata: Metadata = {
  title: "Regulamin – Prezentoskop",
  description: "Regulamin serwisu Prezentoskop: zakres usługi, płatne „Więcej propozycji”, zwroty, reklamacje i kontakt.",
  alternates: { canonical: "/regulamin" },
};

/** DRAFT – to be verified by the owner (and ideally a lawyer) before launch. */
export default function TermsPage() {
  return (
    <LegalPage title="Regulamin serwisu Prezentoskop" updated="23 listopada 2026 r.">
      <section>
        <h2>§ 1. Usługodawca i kontakt</h2>
        <p>Serwis Prezentoskop, dostępny pod adresem <strong>https://prezentoskop.pl</strong>, prowadzi:</p>
        <OwnerData />
        <p>
          Kontakt w każdej sprawie, w tym reklamacje: <ContactEmail />.
        </p>
      </section>

      <section>
        <h2>§ 2. Czym jest serwis</h2>
        <ul>
          <li>
            Serwis pomaga dobrać prezent: na podstawie odpowiedzi z quizu i opcjonalnego zdjęcia AI przygotowuje
            profil stylu obdarowanego i proponuje prezenty.
          </li>
          <li>
            <strong>Nie sprzedajemy produktów.</strong> Sprzedawcą jest zawsze sklep, do którego prowadzi link. Umowę
            kupna zawierasz ze sklepem, na jego warunkach (cena, dostawa, zwroty, reklamacje towaru).
          </li>
          <li>
            Propozycje AI są sugestiami. Dokładamy starań, żeby były trafne, ale AI może się pomylić. Przed zakupem
            sprawdź opis, cenę i warunki w sklepie.
          </li>
          <li>
            Wymagania techniczne: aktualna przeglądarka internetowa z włączonym JavaScriptem i dostęp do internetu;
            konto w serwisie ani w Stripe nie jest wymagane.
          </li>
          <li>
            Z serwisu mogą korzystać osoby, które ukończyły <Val v={LEGAL.minAge} ph="[WIEK, np. 16]" /> lat. Płatne wyszukiwanie mogą zamawiać
            wyłącznie osoby pełnoletnie.
          </li>
        </ul>
      </section>

      <section>
        <h2>§ 3. Usługa darmowa</h2>
        <ul>
          <li>
            Obejmuje quiz (kilka pytań, ok. minuty), opcjonalną analizę zdjęcia i opisu osoby oraz 5 propozycji prezentów z naszej
            bazy sprawdzonych produktów z polskich sklepów, a także możliwość udostępnienia wyniku.
          </li>
          <li>
            Propozycje dobieramy z naszej bazy produktów, które zbieramy z publicznych danych zaufanych polskich sklepów
            i których cenę oraz dostępność sprawdzamy automatycznie na stronach sklepów (przy produkcie podajemy datę
            sprawdzenia). AI (model Claude firmy Anthropic) pomaga tylko przy analizie zdjęcia i opisu osoby, którego
            nasz słownik nie rozumie. Wynik pojawia się zwykle od razu.
          </li>
          <li>
            Niektóre linki mogą być <strong>linkami partnerskimi</strong>: jeśli kupisz coś po kliknięciu, możemy
            dostać prowizję od sklepu. Cena dla Ciebie się nie zmienia.
          </li>
          <li>
            Ceny i dostępność są aktualne na chwilę sprawdzenia albo, dla produktów z naszej bazy, pochodzą z danych
            przekazywanych przez sklepy (aktualizowanych raz na dobę), i mogą się różnić od aktualnych. Wiążąca jest
            cena w sklepie.
          </li>
          <li>Umowa o usługę darmową zawierana jest z chwilą rozpoczęcia quizu i kończy się po wyświetleniu wyniku.</li>
        </ul>
      </section>

      <section>
        <h2>§ 4. Zdjęcia</h2>
        <ul>
          <li>Możesz dodać wyłącznie swoje zdjęcie albo zdjęcie osoby, która się na to zgodziła.</li>
          <li>Nie wolno dodawać zdjęć dzieci ani treści niezgodnych z prawem lub naruszających cudze prawa.</li>
          <li>
            Zdjęcie służy wyłącznie do analizy stylu przez AI i nie jest przez nas zapisywane. Szczegóły w{" "}
            <Link href="/prywatnosc" className="underline">polityce prywatności</Link>.
          </li>
          <li>Obowiązują dzienne limity analiz (obecnie 3 ze zdjęciem i 20 bez zdjęcia).</li>
        </ul>
      </section>

      <section>
        <h2>§ 5. Płatne „Więcej propozycji”</h2>
        {!arePaymentsEnabled() && (
          <p className="rounded-xl bg-secondary p-3 text-sm">
            <strong>Ta opcja jest w przygotowaniu</strong> (na stronie wyników widać „już wkrótce”). Poniższe zasady
            obowiązują od uruchomienia sprzedaży.
          </p>
        )}
        <ul>
          <li>
            To usługa cyfrowa. Obejmuje: rozszerzone wyszukiwanie w <CatalogScope />, czyli dokładniejsze
            dopasowanie do osoby (budżet, odbiorca, wiek, styl, okazja oraz opis osoby i profil stylu ze zdjęcia),
            wyłącznie wśród produktów, których cenę i dostępność sprawdziliśmy w ciągu ostatnich 3 dni, szybkie sprawdzenie
            działania linków przed pokazaniem wyniku, przedstawienie 10 propozycji z co najmniej 5 różnych sklepów
            (zamiast 5 z wyniku darmowego, bez powtórzeń z niego) oraz 3 dedykacji na bilecik. Wyszukiwanie nie
            przeszukuje całego internetu: działa na naszej bazie sprawdzonych produktów. Jeśli nie uzbieramy 10
            propozycji, stosujemy zwrot opisany poniżej.
          </li>
          <li>
            Dostępne są dwie oferty: <strong>jedno wyszukiwanie</strong> (4,99 zł brutto) oraz{" "}
            <strong>pakiet na 10 osób</strong>, czyli 10 wyszukiwań dla 10 różnych wyników. Pakiet kosztuje 14,99 zł
            brutto. Cena widoczna
            przy przycisku płatności jest ceną, którą zapłacisz. Płatność jest jednorazowa, przez Stripe (BLIK lub
            karta). Jeden wynik można opłacić tylko raz.
          </li>
          <li>
            Pakiet nie ma terminu ważności ani konta: dostęp do niego daje przeglądarka, w której go kupiono, oraz link
            do pakietu pokazywany po zakupie (nie udostępniaj go). Wyszukiwanie z pakietu, które nie znajdzie 10
            sprawdzonych propozycji, wraca do pakietu (nie zużywa wyszukiwania). <Review>do weryfikacji przez prawnika: zwrot za
            niewykorzystane wyszukiwania z pakietu i prawo odstąpienia</Review>
          </li>
          <li>Umowa zostaje zawarta z chwilą potwierdzenia płatności. Wyniki pojawiają się zwykle w ciągu 1–3 minut.</li>
          <li>
            <strong>Ceny i dostępność są aktualne na chwilę sprawdzenia</strong> (godzina sprawdzenia jest podana przy
            każdym produkcie). Mogą się później zmienić, a wiążąca jest cena w sklepie w chwili zakupu.
          </li>
          <li>
            <strong>Sprzedawcą produktów jest dany sklep</strong>, nie my. Część linków może być linkami partnerskimi.
          </li>
          <li>
            <strong>Automatyczny zwrot</strong>: jeśli przy pojedynczym wyszukiwaniu znajdziemy mniej niż 10
            sprawdzonych propozycji albo wystąpi błąd, automatycznie zwracamy całą zapłaconą kwotę tą samą metodą
            płatności. Nie musisz o to prosić. Znalezione propozycje możesz wtedy obejrzeć za darmo.
            Zwrot zlecamy od razu, a jego zaksięgowanie zależy od banku (zwykle do <Val v={LEGAL.refundDays} ph="[LICZBA]" /> dni roboczych).
            Darmowe wyniki pozostają dostępne.
          </li>
        </ul>
      </section>

      <section>
        <h2>§ 6. Prawo odstąpienia od umowy</h2>
        <p>
          Konsumentowi co do zasady przysługuje prawo odstąpienia od umowy zawartej na odległość w ciągu 14 dni. Przed
          płatnością prosimy o wyraźną zgodę na rozpoczęcie usługi i dostarczenie treści cyfrowej przed upływem tego
          terminu. Po jej wyrażeniu i wykonaniu usługi prawo odstąpienia nie przysługuje (art. 38 ust. 1 pkt 1 i 13
          ustawy o prawach konsumenta – <Review>do weryfikacji przez prawnika</Review>). Nie wpływa to na automatyczny
          zwrot z § 5 ani na prawa z tytułu niezgodności usługi z umową.
        </p>
      </section>

      <section>
        <h2>§ 7. Reklamacje</h2>
        <ul>
          <li>
            Jeśli usługa nie działa tak, jak opisano, napisz na <ContactEmail />. Podaj adres wyniku (link) lub kod
            z karty wyniku oraz opis problemu.
          </li>
          <li>Odpowiemy w ciągu 14 dni od otrzymania reklamacji.</li>
          <li>
            Konsumentowi przysługują uprawnienia z tytułu niezgodności treści lub usługi cyfrowej z umową, przewidziane
            w ustawie o prawach konsumenta (m.in. doprowadzenie do zgodności, obniżenie ceny, odstąpienie od umowy).
          </li>
          <li>
            Reklamacje dotyczące kupionych produktów (towarów) składasz w sklepie, który je sprzedał.
          </li>
          <li>
            Konsument może skorzystać z pozasądowych sposobów rozpatrywania sporów, np. z pomocy miejskiego lub
            powiatowego rzecznika konsumentów albo Wojewódzkiego Inspektoratu Inspekcji Handlowej.
          </li>
        </ul>
      </section>

      <section>
        <h2>§ 8. Przypomnienia e-mail</h2>
        <p>
          Zapis na przypomnienia jest dobrowolny i wymaga zgody oraz potwierdzenia kliknięciem w link w e-mailu. Każda
          wiadomość zawiera link do wypisania się, który usuwa Twój adres z listy.
        </p>
      </section>

      <section>
        <h2>§ 9. Zasady korzystania</h2>
        <ul>
          <li>Nie wolno korzystać z serwisu w sposób zakłócający jego działanie, automatycznie (boty) ani niezgodnie z prawem.</li>
          <li>Możemy czasowo ograniczyć dostęp przy próbach nadużyć.</li>
        </ul>
      </section>

      <section>
        <h2>§ 10. Postanowienia końcowe</h2>
        <ul>
          <li>Regulamin może się zmienić. Zmiany nie dotyczą usług już opłaconych.</li>
          <li>W sprawach nieuregulowanych stosuje się prawo polskie, w szczególności Kodeks cywilny, ustawę o prawach konsumenta i ustawę o świadczeniu usług drogą elektroniczną.</li>
          <li>Postanowienia regulaminu nie ograniczają praw konsumenta wynikających z przepisów prawa.</li>
        </ul>
      </section>
    </LegalPage>
  );
}
