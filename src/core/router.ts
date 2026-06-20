import type { HttpRequest, HttpResponse, TemplatedApp } from 'uWebSockets.js';
import { applyCorsHeaders } from './middleware/cors';
import { applySecurityHeaders } from './middleware/security-headers';
import { globalRateLimiter } from './middleware/rate-limit';
import { sendError } from './http/response';
import { logger } from './logger';
import { requestContextStorage, createRequestContext } from './request-context';
import { flushAudit } from './audit';
import { incrementActive, decrementActive, recordRequest } from './metrics';

type Handler = (res: HttpResponse, req: HttpRequest) => void | Promise<void>;

function wrap(fullRoute: string, handler: Handler): Handler {
  return (res, req) => {
    // Capture uWS req values SYNCHRONOUSLY before any await (uWS requirement)
    const incomingRequestId = req.getHeader('x-request-id');
    const method = req.getMethod().toUpperCase();
    const url = req.getUrl();

    const context = createRequestContext(method, url, incomingRequestId || undefined);

    (res as any).__aborted = false;

    // incrementActive and onAborted MUST be in the synchronous handler body,
    // not inside the AsyncLocalStorage callback — Bun may not call run() callbacks
    // synchronously, which would cause uWS to see the handler return before
    // onAborted is registered (undefined behavior on abort).
    incrementActive();
    let decremented = false;
    const releaseActive = () => {
      if (!decremented) {
        decremented = true;
        decrementActive();
      }
    };

    res.onAborted(() => {
      (res as any).__aborted = true;
      releaseActive();
    });

    // Run inside AsyncLocalStorage — equivalent to NestJS RequestContextMiddleware
    requestContextStorage.run(context, async () => {
      const { requestId, startTime } = context;

      try {
        applySecurityHeaders(res);
        applyCorsHeaders(res, req);
        res.writeHeader('x-request-id', requestId);

        globalRateLimiter.check(req, res);

        logger.info({
          message: `${method} ${url}`,
          context: 'Router',
          meta: { requestId, route: fullRoute },
        });

        await handler(res, req);

        // Flush audit entries AFTER response is sent — equivalent to
        // NestJS ResponseInterceptor calling auditService.flush()
        flushAudit().catch(() => {});

        const statusCode = (res as any).__statusCode ?? 200;
        const durationMs = Date.now() - startTime;
        recordRequest(method, fullRoute, statusCode, durationMs);

        logger.info({
          message: `${method} ${url} completed`,
          context: 'Router',
          meta: { requestId, statusCode, durationMs },
        });
      } catch (error) {
        const durationMs = Date.now() - startTime;
        logger.error({
          message: `${method} ${url} error`,
          context: 'Router',
          meta: {
            requestId,
            error: error instanceof Error ? error.message : String(error),
            durationMs,
          },
        });
        sendError(res, error, url, requestId);

        const statusCode = (res as any).__statusCode ?? 500;
        recordRequest(method, fullRoute, statusCode, durationMs);
      } finally {
        releaseActive();
      }
    });
  };
}

export class Router {
  constructor(
    private readonly app: TemplatedApp,
    private readonly prefix = '',
  ) {}

  get(path: string, handler: Handler): this {
    this.app.get(this.prefix + path, wrap(this.prefix + path || '/', handler));
    return this;
  }

  post(path: string, handler: Handler): this {
    this.app.post(this.prefix + path, wrap(this.prefix + path || '/', handler));
    return this;
  }

  put(path: string, handler: Handler): this {
    this.app.put(this.prefix + path, wrap(this.prefix + path || '/', handler));
    return this;
  }

  patch(path: string, handler: Handler): this {
    this.app.patch(this.prefix + path, wrap(this.prefix + path || '/', handler));
    return this;
  }

  del(path: string, handler: Handler): this {
    this.app.del(this.prefix + path, wrap(this.prefix + path || '/', handler));
    return this;
  }

  options(path: string, handler: Handler): this {
    this.app.options(this.prefix + path, handler);
    return this;
  }
}
