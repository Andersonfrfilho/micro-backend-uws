import { App, type TemplatedApp } from 'uWebSockets.js';
import { env } from '@config/env';
import { applyCorsHeaders } from '@core/middleware/cors';
import { applySecurityHeaders } from '@core/middleware/security-headers';
import { sendJson } from '@core/http/response';
import { renderPrometheus } from '@core/metrics';
import { registerHealthRoutes } from '@modules/health/health.router';
import { registerUserRoutes } from '@modules/user/user.router';
import { registerPokemonRoutes } from '@modules/pokemon/pokemon.router';
import { registerNotificationRoutes } from '@modules/notification/notification.router';
import { buildOpenApiSpec, SWAGGER_HTML } from '@docs/openapi';

export function createApp(): TemplatedApp {
  const app = App({});

  // Preflight CORS — global wildcard
  app.options('/*', (res, req) => {
    applySecurityHeaders(res);
    applyCorsHeaders(res, req);
    res.writeStatus('204').end();
  });

  // OpenAPI spec
  const spec = buildOpenApiSpec();
  app.get('/docs/openapi.json', (res) => {
    res.cork(() => {
      res
        .writeStatus('200')
        .writeHeader('Content-Type', 'application/json')
        .end(JSON.stringify(spec, null, 2));
    });
  });

  // Swagger UI
  const swaggerHtml = SWAGGER_HTML(`http://localhost:${env.PORT}/docs/openapi.json`);
  app.get('/docs', (res) => {
    res.cork(() => {
      res
        .writeStatus('200')
        .writeHeader('Content-Type', 'text/html; charset=utf-8')
        .end(swaggerHtml);
    });
  });

  // Prometheus metrics — plain text, no middleware, designed for scraping
  app.get('/metrics', (res) => {
    res.cork(() => {
      res
        .writeStatus('200')
        .writeHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
        .end(renderPrometheus());
    });
  });

  // Routes
  registerHealthRoutes(app);
  registerUserRoutes(app);
  registerPokemonRoutes(app);
  registerNotificationRoutes(app);

  // 404 fallback
  app.any('/*', (res, req) => {
    sendJson(res, 404, {
      statusCode: 404,
      code: 'NOT_FOUND',
      message: `Route ${req.getMethod().toUpperCase()} ${req.getUrl()} not found`,
      timestamp: new Date().toISOString(),
    });
  });

  return app;
}
