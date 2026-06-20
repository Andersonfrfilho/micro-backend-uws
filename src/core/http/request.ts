import type { HttpRequest, HttpResponse } from 'uWebSockets.js';
import { AppError } from '@core/errors/app-error';

export function readBody(res: HttpResponse): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    res.onData((chunk, isLast) => {
      body += Buffer.from(chunk).toString();
      if (isLast) resolve(body);
    });
    res.onAborted(() => reject(new Error('Request aborted')));
  });
}

export async function parseJsonBody<T>(res: HttpResponse): Promise<T> {
  const raw = await readBody(res);
  if (!raw) throw new AppError('BAD_REQUEST', 'Request body is required');
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new AppError('BAD_REQUEST', 'Invalid JSON body');
  }
}

export function getQueryParams(req: HttpRequest): Record<string, string> {
  const qs = req.getQuery();
  if (!qs) return {};
  const params: Record<string, string> = {};
  new URLSearchParams(qs).forEach((value, key) => {
    params[key] = value;
  });
  return params;
}

export function getClientIp(req: HttpRequest): string {
  const forwarded = req.getHeader('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  const clientIp = req.getHeader('x-client-ip');
  if (clientIp) return clientIp;
  return 'unknown';
}

export function getHeader(req: HttpRequest, name: string): string {
  return req.getHeader(name.toLowerCase());
}
