import type { HttpRequest, HttpResponse } from 'uWebSockets.js';
import { Errors } from '@core/errors/app-error';
import { getClientIp } from '@core/http/request';

export interface RateLimitConfig {
  maxAttempts: number;
  windowMs: number;
}

interface Record {
  count: number;
  resetTime: number;
}

export class RateLimiter {
  private readonly store = new Map<string, Record>();
  private readonly cleanup: Timer;

  constructor(private readonly config: RateLimitConfig) {
    this.cleanup = setInterval(() => this.cleanExpired(), 60_000);
  }

  check(req: HttpRequest, res: HttpResponse): void {
    const ip = getClientIp(req);
    const now = Date.now();
    let record = this.store.get(ip);

    if (!record || now > record.resetTime) {
      record = { count: 1, resetTime: now + this.config.windowMs };
      this.store.set(ip, record);
      return;
    }

    record.count++;

    if (record.count > this.config.maxAttempts) {
      const retryAfter = Math.ceil((record.resetTime - now) / 1000);
      throw Errors.rateLimit(retryAfter);
    }

    res.writeHeader('X-RateLimit-Limit', String(this.config.maxAttempts));
    res.writeHeader('X-RateLimit-Remaining', String(this.config.maxAttempts - record.count));
    res.writeHeader('X-RateLimit-Reset', String(Math.ceil(record.resetTime / 1000)));
  }

  destroy(): void {
    clearInterval(this.cleanup);
  }

  private cleanExpired(): void {
    const now = Date.now();
    for (const [ip, record] of this.store.entries()) {
      if (now > record.resetTime) this.store.delete(ip);
    }
  }
}

export const globalRateLimiter = new RateLimiter({ maxAttempts: 100, windowMs: 60_000 });
