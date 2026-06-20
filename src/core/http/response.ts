import type { HttpResponse } from 'uWebSockets.js';
import { AppError } from '@core/errors/app-error';
import { logger } from '@core/logger';

export function sendJson(res: HttpResponse, status: number, data: unknown): void {
  if ((res as any).__aborted) return;
  res.cork(() => {
    res
      .writeStatus(String(status))
      .writeHeader('Content-Type', 'application/json')
      .end(JSON.stringify(data));
  });
}

export function sendError(
  res: HttpResponse,
  error: unknown,
  path = '/',
  requestId = '',
): void {
  if ((res as any).__aborted) return;

  let statusCode = 500;
  let body: Record<string, unknown>;

  if (error instanceof AppError) {
    statusCode = error.statusCode;
    body = {
      statusCode,
      code: error.code,
      message: error.message,
      path,
      timestamp: new Date().toISOString(),
      ...(error.details !== undefined && { details: error.details }),
    };
  } else {
    const message = error instanceof Error ? error.message : 'Internal server error';
    body = {
      statusCode,
      code: 'INTERNAL_SERVER_ERROR',
      message,
      path,
      timestamp: new Date().toISOString(),
    };
    logger.error({
      message: 'Unhandled error',
      context: 'ErrorHandler',
      meta: {
        error: message,
        stack: error instanceof Error ? error.stack : undefined,
        requestId,
      },
    });
  }

  res.cork(() => {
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
