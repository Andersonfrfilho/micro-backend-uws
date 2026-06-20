import { us_listen_socket_close } from 'uWebSockets.js';
import { env } from '@config/env';
import { logger } from '@core/logger';
import { getActiveRequests } from '@core/metrics';
import { connectPostgres, disconnectPostgres } from '@providers/database/postgres/connection';
import { connectMongo, disconnectMongo } from '@providers/database/mongo/connection';
import { connectRedis, disconnectRedis } from '@providers/cache/redis';
import { connectRabbitMQ, disconnectRabbitMQ } from '@providers/queue/rabbitmq';
import { createApp } from './app';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let listenSocket: any = null;

async function drainRequests(timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (getActiveRequests() > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const remaining = getActiveRequests();
  if (remaining > 0) {
    logger.warn({
      message: `Shutdown: ${remaining} request(s) still active after drain timeout — forcing close`,
      context: 'Bootstrap',
    });
  }
}

async function bootstrap() {
  logger.info({ message: 'Starting micro-backend-uws...', context: 'Bootstrap' });

  // Connect all providers (non-fatal for optional services)
  await connectPostgres();
  await connectMongo().catch((err) =>
    logger.warn({ message: 'MongoDB unavailable — continuing', context: 'Bootstrap', meta: { error: String(err) } }),
  );
  await connectRedis().catch((err) =>
    logger.warn({ message: 'Redis unavailable — continuing', context: 'Bootstrap', meta: { error: String(err) } }),
  );
  await connectRabbitMQ();

  const app = createApp();

  app.listen(env.PORT, (token) => {
    if (!token) {
      logger.fatal({ message: `Failed to listen on port ${env.PORT}`, context: 'Bootstrap' });
      process.exit(1);
    }
    listenSocket = token;
    logger.info({
      message: `Server running on http://0.0.0.0:${env.PORT}`,
      context: 'Bootstrap',
      meta: {
        port: env.PORT,
        env: env.NODE_ENV,
        docs: `http://localhost:${env.PORT}/docs`,
        metrics: `http://localhost:${env.PORT}/metrics`,
      },
    });
  });

  async function shutdown(signal: string) {
    logger.info({ message: `Received ${signal} — shutting down gracefully`, context: 'Bootstrap' });

    // 1. Stop accepting new connections
    if (listenSocket) {
      us_listen_socket_close(listenSocket);
      listenSocket = null;
      logger.info({ message: 'Stopped accepting new connections', context: 'Bootstrap' });
    }

    // 2. Drain in-flight requests (max 30 s)
    logger.info({
      message: `Waiting for ${getActiveRequests()} active request(s) to complete...`,
      context: 'Bootstrap',
    });
    await drainRequests(30_000);

    // 3. Disconnect providers
    await Promise.allSettled([
      disconnectPostgres(),
      disconnectMongo(),
      disconnectRedis(),
      disconnectRabbitMQ(),
    ]);

    logger.info({ message: 'Shutdown complete', context: 'Bootstrap' });
    process.exit(0);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('Bootstrap failed:', err);
  process.exit(1);
});
