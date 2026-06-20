import type { TemplatedApp } from 'uWebSockets.js';
import { Router } from '@core/router';
import { sendJson, sendError } from '@core/http/response';
import { healthService } from './health.service';

export function registerHealthRoutes(app: TemplatedApp): void {
  const router = new Router(app, '/health');

  router.get('', (res) => {
    const status = healthService.check();
    sendJson(res, 200, status);
  });

  router.get('/cache-test', async (res) => {
    try {
      const result = await healthService.checkCache();
      sendJson(res, 200, result);
    } catch (error) {
      sendError(res, error, '/health/cache-test');
    }
  });

  router.get('/queue-test', async (res) => {
    try {
      const result = await healthService.checkQueue();
      sendJson(res, 200, result);
    } catch (error) {
      sendError(res, error, '/health/queue-test');
    }
  });
}
