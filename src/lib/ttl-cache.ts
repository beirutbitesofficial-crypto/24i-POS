/**
 * Tiny in-process cache with a time-to-live. The database is far from the app server
 * (each round-trip costs ~0.5–1 s), so lookups that every page repeats — the session and
 * the store settings — are kept for a few seconds instead of being re-read on every click.
 * Writes in this process clear the cache; other processes catch up within the TTL.
 */
export function ttlCache<V>(ttlMs: number, max = 500) {
  const map = new Map<string, { at: number; value: Promise<V> }>();
  return {
    get(key: string, load: () => Promise<V>): Promise<V> {
      const hit = map.get(key);
      if (hit && Date.now() - hit.at < ttlMs) return hit.value;
      const value = load();
      // Never cache failures
      value.catch(() => { if (map.get(key)?.value === value) map.delete(key); });
      if (map.size >= max) map.delete(map.keys().next().value as string);
      map.set(key, { at: Date.now(), value });
      return value;
    },
    delete: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  };
}
