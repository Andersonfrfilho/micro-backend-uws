import type { TemplatedApp } from 'uWebSockets.js';
import { Router } from '@core/router';
import { sendJson } from '@core/http/response';
import { parseJsonBody } from '@core/http/request';
import { createUserSchema } from './user.schema';
import { userService } from './user.service';

export function registerUserRoutes(app: TemplatedApp): void {
  const router = new Router(app, '/user');

  router.post('', async (res) => {
    const body = await parseJsonBody(res);
    const parsed = createUserSchema.safeParse(body);

    if (!parsed.success) {
      sendJson(res, 422, {
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: parsed.error.issues,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const user = await userService.createUser(parsed.data);
    sendJson(res, 201, user);
  });

  router.get('', async (res) => {
    const result = await userService.listUsers();
    sendJson(res, 200, result);
  });
}
