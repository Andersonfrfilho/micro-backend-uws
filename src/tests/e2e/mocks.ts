/**
 * Preload file for E2E tests — run with: bun test --preload src/tests/e2e/mocks.ts
 *
 * Called before any test module is imported, so all mock.module registrations
 * here intercept the real modules throughout the entire test run.
 */
import { mock } from 'bun:test';

// Provide a complete env so modules that read env at import time (cors.ts, etc.) don't fail
mock.module('../../config/env', () => ({
  env: {
    NODE_ENV: 'test',
    PORT: 3399,
    PROJECT_NAME: 'micro-backend-uws-test',
    BASE_URL: undefined,
    BASE_URL_DEVELOPMENT: 'http://localhost:3399',
    BASE_URL_STAGING: 'https://api-hml.example.com',
    BASE_URL_PRODUCTION: 'https://api-prod.example.com',
    LOG_LEVEL: 'error',
    CORS_ORIGIN: '*',
    DATABASE_POSTGRES_HOST: 'localhost',
    DATABASE_POSTGRES_PORT: 5432,
    DATABASE_POSTGRES_NAME: 'test_db',
    DATABASE_POSTGRES_USER: 'test',
    DATABASE_POSTGRES_PASSWORD: 'test',
    DATABASE_POSTGRES_SYNCHRONIZE: false,
    DATABASE_POSTGRES_LOGGING: false,
    DATABASE_POSTGRES_TIMEZONE: 'UTC',
    DATABASE_MONGO_HOST: 'localhost',
    DATABASE_MONGO_PORT: 27017,
    DATABASE_MONGO_USERNAME: 'test',
    DATABASE_MONGO_PASSWORD: 'test',
    DATABASE_MONGO_NAME: 'test_mongo',
    CACHE_REDIS_HOST: 'localhost',
    CACHE_REDIS_PORT: 6379,
    CACHE_REDIS_PASSWORD: undefined,
    QUEUE_RABBITMQ_HOST: 'localhost',
    QUEUE_RABBITMQ_PORT: 5672,
    QUEUE_RABBITMQ_MANAGEMENT_PORT: 15672,
    QUEUE_RABBITMQ_USER: 'test',
    QUEUE_RABBITMQ_PASS: 'test',
    KEYCLOAK_PORT: 8081,
    KEYCLOAK_ADMIN_USER: 'admin',
    KEYCLOAK_ADMIN_PASSWORD: 'admin',
    KEYCLOAK_DB_USER: 'keycloak',
    KEYCLOAK_DB_PASSWORD: 'keycloak',
    KEYCLOAK_REALM: 'TEST',
    KEYCLOAK_CLIENT_ID: 'test-client',
    KEYCLOAK_CLIENT_SECRET: 'test-secret',
    KEYCLOAK_BASE_URL: 'http://localhost:8081',
  },
}));

// Provider connections — all no-ops
mock.module('../../providers/database/postgres/connection', () => ({
  connectPostgres: async () => {},
  disconnectPostgres: async () => {},
  getDb: () => {
    throw new Error('Postgres not available in E2E mock mode');
  },
}));

mock.module('../../providers/database/mongo/connection', () => ({
  connectMongo: async () => {},
  disconnectMongo: async () => {},
}));

mock.module('../../providers/cache/redis', () => ({
  connectRedis: async () => {},
  disconnectRedis: async () => {},
  cache: {
    get: async () => null,
    set: async () => {},
    del: async () => {},
    exists: async () => false,
  },
}));

mock.module('../../providers/queue/rabbitmq', () => ({
  connectRabbitMQ: async () => {},
  disconnectRabbitMQ: async () => {},
  producer: {
    send: async () => true,
    sendBatch: async () => [],
    sendDelayed: async () => true,
    sendWithTTL: async () => true,
    isHealthy: async () => true,
    getMetrics: () => ({ totalSent: 0, totalFailed: 0, lastSentAt: null }),
  },
}));

mock.module('../../core/unit-of-work', () => ({
  withTransaction: async (fn: () => Promise<unknown>) => fn(),
  getActiveTransaction: () => undefined,
  getDbOrTx: () => {
    throw new Error('DB not available in E2E mock mode');
  },
}));

// User repository — returns predictable in-memory data
mock.module('../../modules/user/user.repository', () => ({
  userRepository: {
    findByEmail: async () => undefined,
    findByCpf: async () => undefined,
    create: async (input: Record<string, unknown>) => ({
      id: 'e2e-user-001',
      name: input.name,
      lastName: input.lastName,
      email: input.email,
      cpf: input.cpf,
      active: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    }),
    findAll: async () => [
      { id: 'e2e-user-001', name: 'Test', lastName: 'User', email: 'test@example.com', active: true },
    ],
    findById: async () => undefined,
    update: async () => undefined,
    softDelete: async () => {},
  },
  phoneRepository: { create: async () => ({ id: 'phone-001', userId: 'e2e-user-001', number: '11999999999', type: 'mobile' }) },
  addressRepository: { create: async () => ({ id: 'addr-001' }) },
  userAddressRepository: { link: async () => {} },
}));
