import type { Metadata } from "next";
import Link from "next/link";

import { CatalogScope } from "@/components/catalog-scope";
import { InfoPage } from "@/components/info/info-page";
import { SITE_NAME } from "@/lib/site";

const DESCRIPTION =
  "Kim jestem, po co powstał Prezentoskop i jak dobieramy prezenty z polskich sklepów. Bez obietnic, których nie spełniamy.";

export const metadata: Metadata = {
  title: `O nas – ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: "/o-nas" },
  openGraph: { type: "website", title: `O nas – ${SITE_NAME}`, description: DESCRIPTION, url: "/o-nas", siteName: SITE_NAME, locale: "pl_PL" },
};

export default function AboutPage() {
  return (
    <InfoPage title="O nas" lead="Cześć, jestem Michał i prowadzę Prezentoskop.">
      <section className="flex flex-col gap-3">
        <h2>Po co powstał Prezentoskop</h2>
        <p>
          Wybór prezentu potrafi zająć cały wieczór: przeglądanie sklepów, porównywanie, wątpliwości, czy to na pewno
          trafi. Prezentoskop ma to skrócić do około minuty. Odpowiadasz na kilka pytań o osobie, której kupujesz prezent,
          a my pokazujemy konkretne produkty z polskich sklepów, z ceną sprawdzoną na stronie produktu i linkiem do
          zakupu.
        </p>
        <p>
          Nie jesteśmy sklepem. Niczego nie sprzedajemy ani nie wysyłamy: pomagamy wybrać, a kupujesz w sklepie, do
          którego prowadzi link.
        </p>
      </section>

      <section className="flex flex-col gap-3">
        <h2>Jak to działa</h2>
        <ul>
          <li>
            <strong>Quiz.</strong> Odpowiadasz na kilka pytań (dla kogo, budżet, okazja, zainteresowania, styl życia, typ
            prezentu). Możesz też opisać osobę kilkoma słowami i dodać zdjęcie. Oba pola są opcjonalne.
          </li>
          <li>
            <strong>Zdjęcie.</strong> Służy tylko do opisania stylu: ubrań, kolorów, dodatków i przedmiotów. Nie oceniamy
            twarzy, wieku ani wyglądu, nie analizujemy zdjęć dzieci i nigdzie nie zapisujemy zdjęcia.
          </li>
          <li>
            <strong>Baza produktów.</strong> Produkty zbieramy automatycznie, bez AI, z publicznych map stron i danych
            strukturalnych zaufanych polskich sklepów z naszej listy (z poszanowaniem pliku robots.txt). Do bazy
            trafiają tylko produkty z ceną w złotych i dostępne w sklepie. Dziś to <CatalogScope />.
          </li>
          <li>
            <strong>Dobór.</strong> Propozycje dobiera algorytm: dopasowuje zainteresowania, odbiorcę, wiek, styl, okazję
            i budżet. AI (model Claude firmy Anthropic) pomaga tylko przy zdjęciu i opisie osoby oraz przy dedykacjach na
            bilecik.
          </li>
          <li>
            <strong>Sprawdzanie.</strong> Po naszej stronie sprawdzamy, że link prowadzi do sklepu z listy i że strona
            produktu działa, a produkt jest dostępny. Produkty, które tego nie spełniają, nie trafiają do wyniku. Przy
            produkcie widzisz datę sprawdzenia ceny.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2>Czego nie obiecujemy</h2>
        <ul>
          <li>AI może się pomylić i nie zna Twojej bliskiej osoby tak dobrze jak Ty. Dlatego do każdej propozycji dodajemy krótkie „dlaczego”, żebyś mógł ocenić trafność.</li>
          <li>Ceny i dostępność mogą się zmienić po sprawdzeniu. Wiążąca jest cena w sklepie w chwili zakupu.</li>
          <li>Nie gwarantujemy, że prezent się spodoba, ani że wskażemy najtańszą ofertę w internecie.</li>
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2>Co dalej</h2>
        <p>
          Jeśli chcesz wiedzieć, na czym zarabiamy, przeczytaj{" "}
          <Link href="/jak-zarabiamy" className="underline underline-offset-4">
            jak zarabiamy
          </Link>
          . Masz pytanie albo uwagę? Napisz przez{" "}
          <Link href="/kontakt" className="underline underline-offset-4">
            formularz kontaktowy
          </Link>
          .
        </p>
      </section>
    </InfoPage>
  );
}
