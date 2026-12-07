/**
 * The recommendation pool of one filter combination, kept 10 minutes in the memory of this server instance. The
 * promise is stored, so requests that arrive while the query is running wait for it instead of repeating it. A failed
 * query is forgotten at once. Callers must not change the returned rows (they are shared).
 * Per instance only: it helps a warm instance and bursts, not a cold start.
 */
export const POOL_CACHE_TTL_MS = 10 * 60 * 1000;
export const POOL_CACHE_MAX_ENTRIES = 100;

export function createPoolCache<T>(ttlMs = POOL_CACHE_TTL_MS, maxEntries = POOL_CACHE_MAX_ENTRIES, now: () => number = Date.now) {
  const entries = new Map<string, { expires: number; value: Promise<T> }>();

  return function cached(key: string, load: () => Promise<T>): Promise<T> {
    const hit = entries.get(key);
    if (hit && hit.expires > now()) return hit.value;
    const entry = { expires: now() + ttlMs, value: load() };
    entries.delete(key);
    entries.set(key, entry);
    // The oldest entry goes first (a Map keeps insertion order).
    if (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);
    entry.value.catch(() => {
      if (entries.get(key) === entry) entries.delete(key);
    });
    return entry.value;
  };
}
