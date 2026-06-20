import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

interface RequestContext {
  requestId: string;
  startTime: number;
  method: string;
  url: string;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContext>();

export function createRequestContext(method: string, url: string, requestId?: string): RequestContext {
  return {
    requestId: requestId || randomUUID(),
    startTime: Date.now(),
    method,
    url,
  };
}

export function getRequestContext(): RequestContext | undefined {
  return requestContextStorage.getStore();
}

export function getRequestId(): string {
  return requestContextStorage.getStore()?.requestId ?? '';
}
