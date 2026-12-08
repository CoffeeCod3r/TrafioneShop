"use client";

import { useCallback, useEffect, useRef } from "react";
import { FileDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics/client";

/** Waits for the pictures, so none is missing in the PDF. */
async function imagesReady(): Promise<void> {
  await Promise.all(
    Array.from(document.querySelectorAll<HTMLImageElement>("[data-print-view] img"), (image) =>
      image.complete
        ? null
        : new Promise<void>((resolve) => {
            image.addEventListener("load", () => resolve(), { once: true });
            image.addEventListener("error", () => resolve(), { once: true });
          }),
    ),
  );
}

/** Opens the browser's print dialog ("Zapisz jako PDF"). `auto` opens it once after the page loads. */
export function PrintButton({ auto = false }: { auto?: boolean }) {
  const started = useRef(false);
  const print = useCallback(async () => {
    await imagesReady();
    track("results_pdf_download");
    window.print();
  }, []);

  useEffect(() => {
    if (!auto || started.current) return;
    started.current = true;
    void print();
  }, [auto, print]);

  return (
    <Button type="button" size="xl" onClick={() => void print()}>
      <FileDown aria-hidden />
      Zapisz jako PDF
    </Button>
  );
}
