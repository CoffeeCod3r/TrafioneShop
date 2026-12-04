// Node module hooks for scripts that import app code: resolves the "@/..." alias (tsconfig paths) to files in the
// repository, trying ".ts", ".tsx" and "/index.ts". Used by `npm run test:search` (see scripts/alias-register.mjs).
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = new URL("../", import.meta.url);

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const base = fileURLToPath(new URL(specifier.slice(2), root));
    for (const suffix of ["", ".ts", ".tsx", "/index.ts"]) {
      const candidate = base + suffix;
      if (!existsSync(candidate)) continue;
      // The app imports JSON through the bundler without an import attribute: add it here.
      if (candidate.endsWith(".json")) {
        const resolved = await nextResolve(pathToFileURL(candidate).href, context);
        return { ...resolved, format: "json", importAttributes: { type: "json" } };
      }
      if (/\.(ts|tsx)$/.test(candidate)) return nextResolve(pathToFileURL(candidate).href, context);
    }
  }
  // Next.js subpath entry points (no "exports" map in its package.json): "next/server" -> "next/server.js".
  if (/^next\/[a-z-]+$/.test(specifier)) return nextResolve(`${specifier}.js`, context);
  return nextResolve(specifier, context);
}
