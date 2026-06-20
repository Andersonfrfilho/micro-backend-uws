import { z } from 'zod';
import type { TemplatedApp } from 'uWebSockets.js';
import { Router } from '@core/router';
import { sendJson, sendNoContent } from '@core/http/response';
import { parseJsonBody, getQueryParams } from '@core/http/request';
import { notificationRepository } from './notification.repository';

const createNotificationSchema = z.object({
  userId: z.string().min(1),
  title: z.string().min(1).max(255),
  message: z.string().min(1),
  type: z.enum(['info', 'warning', 'error', 'success']),
  metadata: z.record(z.unknown()).optional(),
});

const updateNotificationSchema = z.object({
  title: z.string().min(1).max(255).optional(),
  message: z.string().min(1).optional(),
  type: z.enum(['info', 'warning', 'error', 'success']).optional(),
  metadata: z.record(z.unknown()).optional(),
});

function validationError(res: any, issues: z.ZodIssue[]) {
  sendJson(res, 422, {
    statusCode: 422,
    code: 'VALIDATION_ERROR',
    message: 'Validation failed',
    details: issues,
    timestamp: new Date().toISOString(),
  });
}

export function registerNotificationRoutes(app: TemplatedApp): void {
  const router = new Router(app, '/notification');

  router.get('', async (res, req) => {
    const { userId } = getQueryParams(req);
    const notifications = await notificationRepository.findAll(userId);
    sendJson(res, 200, notifications);
  });

  router.post('', async (res) => {
    const body = await parseJsonBody(res);
    const parsed = createNotificationSchema.safeParse(body);
    if (!parsed.success) { validationError(res, parsed.error.issues); return; }

    const notification = await notificationRepository.create(parsed.data);
    sendJson(res, 201, notification);
  });

  router.patch('/mark-all-read', async (res, req) => {
    const body = await parseJsonBody<{ userId: string }>(res);
    if (!body?.userId) {
      sendJson(res, 422, { statusCode: 422, code: 'VALIDATION_ERROR', message: 'userId is required' });
      return;
    }
    await notificationRepository.markAllAsRead(body.userId);
    sendNoContent(res);
  });

  router.get('/:id', async (res, req) => {
    const id = req.getParameter(0);
    const notification = await notificationRepository.findById(id);
    if (!notification) {
      sendJson(res, 404, { statusCode: 404, code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found' });
      return;
    }
    sendJson(res, 200, notification);
  });

  router.put('/:id', async (res, req) => {
    const id = req.getParameter(0);
    const body = await parseJsonBody(res);
    const parsed = updateNotificationSchema.safeParse(body);
    if (!parsed.success) { validationError(res, parsed.error.issues); return; }

    const updated = await notificationRepository.update(id, parsed.data);
    sendJson(res, 200, updated);
  });

  router.patch('/:id/mark-read', async (res, req) => {
    const id = req.getParameter(0);
    const updated = await notificationRepository.markAsRead(id);
    sendJson(res, 200, updated);
  });

  router.del('/:id', async (res, req) => {
    const id = req.getParameter(0);
    await notificationRepository.delete(id);
    sendNoContent(res);
  });
}
