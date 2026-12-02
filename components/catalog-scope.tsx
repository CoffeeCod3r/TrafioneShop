import { getCatalogScope } from "@/lib/catalog/stats";

/** "ponad 4 500 sprawdzonych produktach z 38 polskich sklepów" for the legal and info pages (cached for hours). */
export async function CatalogScope() {
  return <>{await getCatalogScope()}</>;
}
