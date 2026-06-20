import Redis from 'ioredis';
import { env } from '@config/env';
import { logger } from '@core/logger';
import { trackCacheHit, trackCacheMiss } from '@core/request-cache';

let redisClient: Redis | null = null;

export function getRedis(): Redis {
  if (!redisClient) {
    redisClient = new Redis({
      host: env.CACHE_REDIS_HOST,
      port: env.CACHE_REDIS_PORT,
      password: env.CACHE_REDIS_PASSWORD || undefined,
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: true,
      commandTimeout: 5_000,
    });

    redisClient.on('connect', () =>
      logger.info({ message: 'Redis connected', context: 'RedisCache' }),
    );
    redisClient.on('error', (err) =>
      logger.error({
        message: 'Redis error',
        context: 'RedisCache',
        meta: { error: err.message },
      }),
    );
  }
  return redisClient;
}

export const cache = {
  async get<T>(key: string): Promise<T | null> {
    const value = await getRedis().get(key);
    if (!value) {
      trackCacheMiss();
      return null;
    }
    trackCacheHit();
    try {
      return JSON.parse(value) as T;
    } catch {
      return value as unknown as T;
    }
  },

  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    if (ttlSeconds) {
      await getRedis().setex(key, ttlSeconds, serialized);
    } else {
      await getRedis().set(key, serialized);
    }
  },

  async del(key: string): Promise<void> {
    await getRedis().del(key);
  },

  async exists(key: string): Promise<boolean> {
    const result = await getRedis().exists(key);
    return result === 1;
  },
};

export async function connectRedis(): Promise<void> {
  await getRedis().connect();
}

export async function disconnectRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
  }
}
