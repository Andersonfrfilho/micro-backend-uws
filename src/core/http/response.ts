import type { HttpResponse } from 'uWebSockets.js';
import { AppError } from '@core/errors/app-error';
import { logger } from '@core/logger';
import { getRequestId, getRequestContext } from '@core/request-context';
import { env } from '@config/env';

export function sendJson(res: HttpResponse, status: number, data: unknown): void {
  if ((res as any).__aborted) return;
  const ctx = getRequestContext();
  res.cork(() => {
    res
      .writeStatus(String(status))
      .writeHeader('Content-Type', 'application/json');

    // Debug headers: expose per-request I/O cost in non-production
    // Same idea as NestJS interceptors that append timing headers
    if (env.NODE_ENV !== 'production' && ctx?.metrics) {
      const m = ctx.metrics;
      res.writeHeader('X-DB-Queries', String(m.dbQueries));
      res.writeHeader('X-Cache-Hits', String(m.cacheHits));
      res.writeHeader('X-Cache-Misses', String(m.cacheMisses));
      res.writeHeader('X-External-Calls', String(m.externalCalls));
      res.writeHeader('X-Request-Duration-Ms', String(Date.now() - ctx.startTime));
    }

    (res as any).__statusCode = status;
    res.end(JSON.stringify(data));
  });
}

/**
 * Same 3-fallback strategy as the NestJS HttpExceptionFilter:
 * 1. requestId from explicit param (set by Router wrapper)
 * 2. requestId from AsyncLocalStorage (set by RequestContext middleware)
 * 3. empty string
 */
function resolveRequestId(explicitId: string): string {
  if (explicitId) return explicitId;
  return getRequestId();
}

export function sendError(
  res: HttpResponse,
  error: unknown,
  path = '/',
  explicitRequestId = '',
): void {
  if ((res as any).__aborted) return;

  const requestId = resolveRequestId(explicitRequestId);
  const ctx = getRequestContext();

  let statusCode = 500;
  let body: Record<string, unknown>;

  if (error instanceof AppError) {
    error.requestId = requestId;
    statusCode = error.statusCode;
    body = {
      statusCode,
      code: error.code,
      message: error.message,
      path: path || ctx?.path || '/',
      timestamp: error.timestamp,
      requestId,
      ...(error.details !== undefined && { details: error.details }),
    };
  } else {
    const message = error instanceof Error ? error.message : 'Internal server error';
    body = {
      statusCode,
      code: 'INTERNAL_SERVER_ERROR',
      message,
      path: path || ctx?.path || '/',
      timestamp: new Date().toISOString(),
      requestId,
    };
    logger.error({
      message: 'Unhandled error',
      context: 'ErrorHandler',
      meta: {
        error: message,
        stack: error instanceof Error ? error.stack : undefined,
      },
    });
  }

  res.cork(() => {
    (res as any).__statusCode = statusCode;
    res
      .writeStatus(String(statusCode))
      .writeHeader('Content-Type', 'application/json')
      .writeHeader('x-request-id', requestId)
      .end(JSON.stringify(body));
  });
}

export function sendNoContent(res: HttpResponse): void {
  if ((res as any).__aborted) return;
  res.cork(() => {
    res.writeStatus('204').end();
  });
}
