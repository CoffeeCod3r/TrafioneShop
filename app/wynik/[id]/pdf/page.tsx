import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { PrintButton } from "@/components/results/print-button";
import { getResultView } from "@/lib/results";
import { buildSavedResult, formatPln } from "@/lib/save/content";
import { AFFILIATE_NOTICE } from "@/lib/save/email";
import { SITE_URL } from "@/lib/site";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const metadata: Metadata = {
  // The browser proposes the title as the PDF file name.
  title: "Prezentoskop – propozycje prezentów",
  robots: { index: false, follow: false },
};

/**
 * Print view of a result: the browser makes the PDF (no server cost, no extra library). Same content as the
 * e-mail; no photo of the person, no quiz description, no style profile.
 */
export default function ResultPdfPage(props: PageProps) {
  return (
    <Suspense fallback={<p className="py-6">Przygotowujemy dokument…</p>}>
      <PrintView {...props} />
    </Suspense>
  );
}

async function PrintView({ params, searchParams }: PageProps) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [view, query] = await Promise.all([getResultView(id), searchParams]);
  if (!view || view.result.search_status === "searching") notFound();
  const content = buildSavedResult(view, "pdf", SITE_URL);
  // The date below is the day of the download, so this is rendered per request.
  await connection();
  const date = new Date().toLocaleDateString("pl-PL", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Warsaw" });

  return (
    <div data-print-view className="flex flex-col gap-5 py-6">
      <div className="flex flex-col gap-2 print:hidden">
        <PrintButton auto={query.drukuj === "1"} />
        <p className="text-center text-sm text-muted-foreground">W oknie drukowania wybierz „Zapisz jako PDF”.</p>
        <Link href={`/wynik/${id}`} className="self-center text-sm underline">
          Wróć do wyniku
        </Link>
      </div>

      <header className="flex items-center justify-between gap-4 border-b-2 border-ink pb-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- must be loaded before printing */}
        <img src="/logo.svg" alt="Prezentoskop" className="h-10 w-auto" />
        <p className="text-sm">{date}</p>
      </header>

      <h1 className="text-2xl font-extrabold">Twoje propozycje prezentów dla: {content.recipient}</h1>

      <ol className="flex flex-col gap-3">
        {content.items.map((item, index) => (
          <li key={item.href} className="flex break-inside-avoid gap-4 border-b pb-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- must be loaded before printing */}
            <img src={item.imageUrl} alt={item.imageAlt || item.name} width={80} height={80} className="size-20 shrink-0 object-contain" />
            <div className="min-w-0">
              <p className="font-bold">
                {index + 1}. {item.name}
              </p>
              <p>
                <strong>{formatPln(item.pricePln)}</strong> · {item.shop}
              </p>
              {item.reason && <p className="text-sm">Dlaczego pasuje: {item.reason}</p>}
              <a href={item.href} className="text-sm font-semibold underline">
                Zobacz w sklepie
              </a>
            </div>
          </li>
        ))}
      </ol>

      {content.dedications.length > 0 && (
        <section className="break-inside-avoid">
          <h2 className="text-xl font-bold">Dedykacje na kartkę</h2>
          {content.dedications.map((text) => (
            <p key={text} className="mt-2">
              „{text}”
            </p>
          ))}
        </section>
      )}

      <a href={content.resultUrl} className="font-semibold underline">
        Otwórz stronę z wynikiem
      </a>

      <footer className="border-t pt-3 text-xs">
        <p>{AFFILIATE_NOTICE} Ceny mogły się zmienić od chwili sprawdzenia.</p>
        <p className="mt-1 font-bold">prezentoskop.pl</p>
      </footer>
    </div>
  );
}
