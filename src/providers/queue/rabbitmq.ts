import amqplib, { type Connection, type Channel } from 'amqplib';
import { env } from '@config/env';
import { logger } from '@core/logger';

interface MessageOptions {
  exchange?: string;
  persistent?: boolean;
  ttl?: number;
  delay?: number;
}

interface QueueMessage<T = unknown> {
  body: T;
  headers?: Record<string, string>;
  metadata?: {
    correlationId?: string;
    source?: string;
  };
}

interface SendMetrics {
  totalSent: number;
  totalFailed: number;
  lastSentAt: Date | null;
}

let connection: Connection | null = null;
let channel: Channel | null = null;
const metrics: SendMetrics = { totalSent: 0, totalFailed: 0, lastSentAt: null };

const DEFAULT_EXCHANGE = 'zolve.events';

async function getChannel(): Promise<Channel> {
  if (!channel || !connection) {
    const url = `amqp://${env.QUEUE_RABBITMQ_USER}:${env.QUEUE_RABBITMQ_PASS}@${env.QUEUE_RABBITMQ_HOST}:${env.QUEUE_RABBITMQ_PORT}`;
    connection = await amqplib.connect(url);
    channel = await connection.createChannel();
    await channel.assertExchange(DEFAULT_EXCHANGE, 'topic', { durable: true });

    connection.on('error', (err) => {
      logger.error({ message: 'RabbitMQ connection error', context: 'RabbitMQ', meta: { error: err.message } });
      connection = null;
      channel = null;
    });
  }
  return channel;
}

export const producer = {
  async send<T>(routingKey: string, message: QueueMessage<T>, options: MessageOptions = {}): Promise<boolean> {
    try {
      const ch = await getChannel();
      const exchange = options.exchange ?? DEFAULT_EXCHANGE;
      const content = Buffer.from(JSON.stringify(message.body));
      const published = ch.publish(exchange, routingKey, content, {
        persistent: options.persistent ?? true,
        correlationId: message.metadata?.correlationId,
        expiration: options.ttl ? String(options.ttl) : undefined,
        headers: {
          ...message.headers,
          'x-source': message.metadata?.source ?? 'micro-backend-uws',
          ...(options.delay ? { 'x-delay': options.delay } : {}),
        },
      });
      if (published) {
        metrics.totalSent++;
        metrics.lastSentAt = new Date();
      }
      return published;
    } catch (error) {
      metrics.totalFailed++;
      logger.error({
        message: 'Failed to publish message',
        context: 'RabbitMQ',
        meta: { routingKey, error: String(error) },
      });
      throw error;
    }
  },

  async sendBatch<T>(routingKey: string, messages: QueueMessage<T>[], options: MessageOptions = {}): Promise<boolean[]> {
    return Promise.all(messages.map((msg) => this.send(routingKey, msg, options)));
  },

  async sendDelayed<T>(routingKey: string, message: QueueMessage<T>, delayMs: number): Promise<boolean> {
    return this.send(routingKey, message, { delay: delayMs });
  },

  async sendWithTTL<T>(routingKey: string, message: QueueMessage<T>, ttlMs: number): Promise<boolean> {
    return this.send(routingKey, message, { ttl: ttlMs });
  },

  async isHealthy(): Promise<boolean> {
    try {
      await getChannel();
      return true;
    } catch {
      return false;
    }
  },

  getMetrics(): SendMetrics {
    return { ...metrics };
  },
};

export async function connectRabbitMQ(): Promise<void> {
  try {
    await getChannel();
    logger.info({ message: 'RabbitMQ connected', context: 'RabbitMQ' });
  } catch (error) {
    logger.error({
      message: 'RabbitMQ connection failed — will retry on first message',
      context: 'RabbitMQ',
      meta: { error: String(error) },
    });
  }
}

export async function disconnectRabbitMQ(): Promise<void> {
  try {
    await channel?.close();
    await connection?.close();
    channel = null;
    connection = null;
    logger.info({ message: 'RabbitMQ disconnected', context: 'RabbitMQ' });
  } catch {
    // ignore on shutdown
  }
}
