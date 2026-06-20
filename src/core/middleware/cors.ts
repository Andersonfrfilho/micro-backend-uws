import type { HttpRequest, HttpResponse } from 'uWebSockets.js';
import { env } from '@config/env';

const allowedOrigins = env.CORS_ORIGIN.split(',').map((o) => o.trim());
const allowedMethods = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const allowedHeaders = 'Content-Type, Authorization, X-Request-ID';
const exposedHeaders = 'X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-Request-ID';

export function applyCorsHeaders(res: HttpResponse, req: HttpRequest): void {
  const origin = req.getHeader('origin');
  const allowed = allowedOrigins.includes('*') || allowedOrigins.includes(origin);
  res.writeHeader('Access-Control-Allow-Origin', allowed ? origin || '*' : '');
  res.writeHeader('Access-Control-Allow-Credentials', 'true');
  res.writeHeader('Access-Control-Allow-Methods', allowedMethods);
  res.writeHeader('Access-Control-Allow-Headers', allowedHeaders);
  res.writeHeader('Access-Control-Expose-Headers', exposedHeaders);
  res.writeHeader('Access-Control-Max-Age', '3600');
}
