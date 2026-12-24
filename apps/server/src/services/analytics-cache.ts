import type { HubDatabase } from '../db/database.js';

const MAX_CACHE_ENTRIES = 128;
const cacheByDb = new WeakMap<HubDatabase, Map<string, unknown>>();

function getDbCache(db: HubDatabase): Map<string, unknown> {
  let cache = cacheByDb.get(db);
  if (!cache) {
    cache = new Map<string, unknown>();
    cacheByDb.set(db, cache);
  }
  return cache;
}

/**
 * Bounded LRU cache keyed by the database's monotonic mutation version.
 * Any write transaction or direct mutation invalidates stale entries automatically.
 */
export function cachedAnalytics<T>(
  db: HubDatabase,
  keyParts: readonly unknown[],
  compute: () => T,
): T {
  const cache = getDbCache(db);
  const key = `${db.getMutationVersion()}:${JSON.stringify(keyParts)}`;

  if (cache.has(key)) {
    const value = cache.get(key) as T;
    // Refresh LRU position
    cache.delete(key);
    cache.set(key, value);
    return value;
  }

  const value = compute();
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
  return value;
}

export function clearAnalyticsCache(db: HubDatabase): void {
  cacheByDb.get(db)?.clear();
}
