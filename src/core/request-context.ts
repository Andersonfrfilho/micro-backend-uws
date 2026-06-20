import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/**
 * Same shape as the NestJS template's RequestContext interface
 * (src/modules/shared/interfaces/context.interface.ts).
 * Populated once per request in the Router wrapper — read from
 * anywhere via getRequestContext() without passing through params.
 */
export interface RequestContext {
  requestId: string;
  userId?: string;        // populated after auth middleware
  timestamp: Date;
  path: string;
  method: string;
  startTime: number;
  url: string;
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
