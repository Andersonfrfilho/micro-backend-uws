import { env } from '@config/env';
import { logger } from '@core/logger';
import { connectPostgres, disconnectPostgres } from '@providers/database/postgres/connection';
import { connectMongo, disconnectMongo } from '@providers/database/mongo/connection';
import { connectRedis, disconnectRedis } from '@providers/cache/redis';
import { connectRabbitMQ, disconnectRabbitMQ } from '@providers/queue/rabbitmq';
import { createApp } from './app';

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
    logger.info({
      message: `Server running on http://0.0.0.0:${env.PORT}`,
      context: 'Bootstrap',
      meta: {
        port: env.PORT,
        env: env.NODE_ENV,
        docs: `http://localhost:${env.PORT}/docs`,
      },
    });
  });

  // Graceful shutdown
  async function shutdown(signal: string) {
    logger.info({ message: `Received ${signal}, shutting down...`, context: 'Bootstrap' });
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
