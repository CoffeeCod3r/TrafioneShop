/**
 * Runs in the browser before the app code.
 * Zod tries `new Function` once to see whether it may compile validators. Our CSP has no 'unsafe-eval', so the
 * browser reports that attempt as a violation even though Zod catches the error. `jitless` skips the attempt.
 * Set through Zod's global object so this file does not pull Zod into every page.
 */
const scope = globalThis as typeof globalThis & { __zod_globalConfig?: { jitless?: boolean } };
scope.__zod_globalConfig = { ...scope.__zod_globalConfig, jitless: true };

export {};
