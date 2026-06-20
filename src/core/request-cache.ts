import { getRequestContext } from './request-context';

/**
 * Request-scoped in-memory cache backed by Map inside AsyncLocalStorage.
 *
 * Key difference from Redis (process-level):
 *   Redis  → shared across all requests + all instances
 *   This   → isolated per request, zero network, zero serialization
 *
 * When to use:
 *   ✅ Same value needed in multiple layers of ONE request
 *      (middleware → service → repository → event publisher)
 *   ✅ Expensive compute that repeats within a request (JWT decode, regex, crypto)
 *   ✅ DB entity already loaded that other layers also need
 *   ✅ Collecting per-request telemetry (query count, cache hits)
 *
 * When NOT to use:
 *   ❌ Data that must survive across requests → use Redis
 *   ❌ Data shared between concurrent requests → use Redis
 *   ❌ Long-lived state → not request-scoped
 */
export function withRequestCache<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const ctx = getRequestContext();
  if (!ctx) return fn();

  if (ctx.cache.has(key)) {
    return Promise.resolve(ctx.cache.get(key) as T);
  }

  return fn().then((result) => {
    ctx.cache.set(key, result);
    return result;
  });
}

export function getFromRequestCache<T>(key: string): T | undefined {
  return getRequestContext()?.cache.get(key) as T | undefined;
}

export function setInRequestCache(key: string, value: unknown): void {
  getRequestContext()?.cache.set(key, value);
}

export function hasInRequestCache(key: string): boolean {
  return getRequestContext()?.cache.has(key) ?? false;
}

// ─── Metrics helpers (tracks I/O costs accumulated in the request) ────────────

export function trackDbQuery(): void {
  const m = getRequestContext()?.metrics;
  if (m) m.dbQueries++;
}

export function trackCacheHit(): void {
  const m = getRequestContext()?.metrics;
  if (m) m.cacheHits++;
}

export function trackCacheMiss(): void {
  const m = getRequestContext()?.metrics;
  if (m) m.cacheMisses++;
}

export function trackExternalCall(): void {
  const m = getRequestContext()?.metrics;
  if (m) m.externalCalls++;
}

export function getRequestMetrics() {
  return getRequestContext()?.metrics ?? null;
}
