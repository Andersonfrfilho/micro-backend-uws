import { cache } from '@providers/cache/redis';
import { producer } from '@providers/queue/rabbitmq';
import { logger } from '@core/logger';

export interface HealthStatus {
  status: 'ok' | 'degraded';
  service: string;
  uptime: number;
  timestamp: string;
}

export const healthService = {
  check(): HealthStatus {
    return {
      status: 'ok',
      service: 'micro-backend-uws',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    };
  },

  async checkCache() {
    const logCtx = 'HealthService.checkCache';
    const testKey = 'health:cache:test';
    const testValue = { message: 'Hello from Redis!', timestamp: new Date().toISOString() };

    await cache.set(testKey, testValue, 60);
    logger.info({ message: 'Cache set OK', context: logCtx });

    const retrieved = await cache.get(testKey);
    logger.info({ message: 'Cache get OK', context: logCtx, meta: { retrieved } });

    const encKey = 'health:cache:enc';
    const encoded = Buffer.from(JSON.stringify(testValue)).toString('base64');
    await cache.set(encKey, encoded, 60);
    const encRaw = await cache.get<string>(encKey);
    const decoded = encRaw ? JSON.parse(Buffer.from(encRaw, 'base64').toString('utf-8')) : null;

    await cache.del(testKey);
    await cache.del(encKey);
    logger.info({ message: 'Cache delete OK', context: logCtx });

    return {
      success: true,
      message: 'Redis cache test completed',
      results: {
        set: 'OK',
        get: retrieved ? 'OK' : 'FAILED',
        encryptedSet: 'OK',
        encryptedGet: decoded ? 'OK' : 'FAILED',
        delete: 'OK',
        data: { original: testValue, retrieved, decoded },
      },
    };
  },

  async checkQueue() {
    const logCtx = 'HealthService.checkQueue';

    const healthy = await producer.isHealthy();
    logger.info({ message: 'Queue health OK', context: logCtx, meta: { healthy } });

    const testMsg = {
      body: { type: 'health-test', message: 'Hello!', timestamp: new Date().toISOString(), testId: `test-${Date.now()}` },
      headers: { 'content-type': 'application/json', 'message-type': 'test' },
      metadata: { correlationId: `health-${Date.now()}`, source: 'health-router' },
    };

    await producer.send('health.test', testMsg, { exchange: 'health' });
    logger.info({ message: 'Send single OK', context: logCtx });

    await producer.sendBatch('health.test', [
      { body: { type: 'batch-1', data: 'First' }, metadata: { correlationId: `batch-1-${Date.now()}` } },
      { body: { type: 'batch-2', data: 'Second' }, metadata: { correlationId: `batch-2-${Date.now()}` } },
    ], { exchange: 'health' });
    logger.info({ message: 'Send batch OK', context: logCtx });

    await producer.sendDelayed('health.test', { body: { type: 'delayed', delaySeconds: 30 }, metadata: { correlationId: `delayed-${Date.now()}` } }, 30_000);
    logger.info({ message: 'Send delayed OK', context: logCtx });

    await producer.sendWithTTL('health.test', { body: { type: 'ttl', expiresIn: '5 minutes' }, metadata: { correlationId: `ttl-${Date.now()}` } }, 300_000);
    logger.info({ message: 'Send TTL OK', context: logCtx });

    const metrics = producer.getMetrics();
    logger.info({ message: 'Metrics OK', context: logCtx, meta: { metrics } });

    return {
      success: true,
      message: 'RabbitMQ queue test completed',
      results: { healthy, metrics },
    };
  },
};
