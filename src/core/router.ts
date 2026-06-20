import type { HttpRequest, HttpResponse, TemplatedApp } from 'uWebSockets.js';
import { applyCorsHeaders } from './middleware/cors';
import { applySecurityHeaders } from './middleware/security-headers';
import { globalRateLimiter } from './middleware/rate-limit';
import { sendError } from './http/response';
import { logger } from './logger';
import { randomUUID } from 'node:crypto';

type Handler = (res: HttpResponse, req: HttpRequest) => void | Promise<void>;

function wrap(path: string, handler: Handler): Handler {
  return async (res, req) => {
    const requestId = req.getHeader('x-request-id') || randomUUID();
    const method = req.getMethod().toUpperCase();
    const url = req.getUrl();
    const start = Date.now();

    (res as any).__aborted = false;
    res.onAborted(() => {
      (res as any).__aborted = true;
    });

    try {
      applySecurityHeaders(res);
      applyCorsHeaders(res, req);
      res.writeHeader('x-request-id', requestId);

      globalRateLimiter.check(req, res);

      logger.info({
        message: `${method} ${url}`,
        context: 'Router',
        meta: { requestId, path },
      });

      await handler(res, req);

      logger.info({
        message: `${method} ${url} completed`,
        context: 'Router',
        meta: { requestId, durationMs: Date.now() - start },
      });
    } catch (error) {
      logger.error({
        message: `${method} ${url} error`,
        context: 'Router',
        meta: {
          requestId,
          error: error instanceof Error ? error.message : String(error),
          durationMs: Date.now() - start,
        },
      });
      sendError(res, error, url, requestId);
    }
  };
}

export class Router {
  constructor(
    private readonly app: TemplatedApp,
    private readonly prefix = '',
  ) {}

  get(path: string, handler: Handler): this {
    this.app.get(this.prefix + path, wrap(path, handler));
    return this;
  }

  post(path: string, handler: Handler): this {
    this.app.post(this.prefix + path, wrap(path, handler));
    return this;
  }

  put(path: string, handler: Handler): this {
    this.app.put(this.prefix + path, wrap(path, handler));
    return this;
  }

  patch(path: string, handler: Handler): this {
    this.app.patch(this.prefix + path, wrap(path, handler));
    return this;
  }

  del(path: string, handler: Handler): this {
    this.app.del(this.prefix + path, wrap(path, handler));
    return this;
  }

  options(path: string, handler: Handler): this {
    this.app.options(this.prefix + path, handler);
    return this;
  }
}
