import type { HttpResponse } from 'uWebSockets.js';

export function applySecurityHeaders(res: HttpResponse): void {
  res.writeHeader('X-Content-Type-Options', 'nosniff');
  res.writeHeader('X-Frame-Options', 'DENY');
  res.writeHeader('X-XSS-Protection', '1; mode=block');
  res.writeHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.writeHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'",
  );
  res.writeHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}
