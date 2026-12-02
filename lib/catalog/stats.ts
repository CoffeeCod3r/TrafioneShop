import { cacheLife } from "next/cache";

import { catalogScope } from "@/lib/catalog/claim";
import { getRepos } from "@/lib/services/db";

/**
 * "ponad 4 500 sprawdzonych produktach z 38 polskich sklepów", read from the database and cached for hours (the
 * pages that show it stay static). Never throws: without a database the wording simply has no numbers.
 */
export async function getCatalogScope(): Promise<string> {
  "use cache";
  cacheLife("hours");
  try {
    return catalogScope(await getRepos().crawl.catalogStats());
  } catch {
    return catalogScope({ products: 0, shops: 0 });
  }
}
