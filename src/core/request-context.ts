import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/**
 * Same shape as the NestJS template's RequestContext interface
 * (src/modules/shared/interfaces/context.interface.ts).
 *
 * cache: Map<string, unknown> → request-scoped in-memory cache.
 * Lives exactly as long as the request. GC'd automatically when
 * the async context ends — no manual cleanup needed.
 *
 * Use it to avoid redundant I/O within a single request:
 *   - JWT decode (can happen in middleware + service + audit log)
 *   - User entity (auth guard + service + RabbitMQ event)
 *   - Permission check (guard + repository layer)
 *   - DB query counter / cache hit metrics (debug headers)
 */
export interface RequestContext {
  requestId: string;
  userId?: string;        // populated after auth middleware
  timestamp: Date;
  path: string;
  method: string;
  startTime: number;
  url: string;
  cache: Map<string, unknown>;
  metrics: RequestMetrics;
}

export interface RequestMetrics {
  dbQueries: number;
  cacheHits: number;
  cacheMisses: number;
  externalCalls: number;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContext>();

export function createRequestContext(
  method: string,
  url: string,
  requestId?: string,
): RequestContext {
  return {
    requestId: requestId || randomUUID(),
    timestamp: new Date(),
    startTime: Date.now(),
    method,
    url,
    path: url.split('?')[0],
    cache: new Map(),
    metrics: { dbQueries: 0, cacheHits: 0, cacheMisses: 0, externalCalls: 0 },
  };
}

export function getRequestContext(): RequestContext | undefined {
  return requestContextStorage.getStore();
}

export function getRequestId(): string {
  return requestContextStorage.getStore()?.requestId ?? '';
}

export function setUserId(userId: string): void {
  const store = requestContextStorage.getStore();
  if (store) store.userId = userId;
}
