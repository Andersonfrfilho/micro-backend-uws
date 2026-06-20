import { z } from 'zod';

const envSchema = z.object({
  // ============================================
  // API Configuration
  // ============================================
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3334),
  PROJECT_NAME: z.string().default('micro-backend-uws'),
  BASE_URL: z.string().optional(),
  BASE_URL_DEVELOPMENT: z.string().default('http://localhost:3334'),
  BASE_URL_STAGING: z.string().default('https://api-hml.example.com'),
  BASE_URL_PRODUCTION: z.string().default('https://api-prod.example.com'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  // ============================================
  // CORS
  // ============================================
  CORS_ORIGIN: z.string().default('http://localhost:3000'),

  // ============================================
  // Database — PostgreSQL
  // ============================================
  DATABASE_POSTGRES_HOST: z.string().default('localhost'),
  DATABASE_POSTGRES_PORT: z.coerce.number().default(5432),
  DATABASE_POSTGRES_NAME: z.string().default('backend_database_postgres'),
  DATABASE_POSTGRES_USER: z.string().default('postgres'),
  DATABASE_POSTGRES_PASSWORD: z.string(),
  DATABASE_POSTGRES_SYNCHRONIZE: z.coerce.boolean().default(false),
  DATABASE_POSTGRES_LOGGING: z.coerce.boolean().default(false),
  DATABASE_POSTGRES_TIMEZONE: z.string().default('UTC'),

  // ============================================
  // Database — MongoDB
  // ============================================
  MONGO_URI: z.string().optional(),
  DATABASE_MONGO_HOST: z.string().default('database_mongo'),
  DATABASE_MONGO_PORT: z.coerce.number().default(27017),
  DATABASE_MONGO_USERNAME: z.string().default('mongo'),
  DATABASE_MONGO_PASSWORD: z.string(),
  DATABASE_MONGO_NAME: z.string().default('backend_database_mongo'),

  // ============================================
  // Cache — Redis
  // ============================================
  CACHE_REDIS_HOST: z.string().default('cache_redis'),
  CACHE_REDIS_PORT: z.coerce.number().default(6379),
  CACHE_REDIS_PASSWORD: z.string().optional(),

  // ============================================
  // Queue — RabbitMQ
  // ============================================
  QUEUE_RABBITMQ_HOST: z.string().default('queue_rabbitmq'),
  QUEUE_RABBITMQ_PORT: z.coerce.number().default(5672),
  QUEUE_RABBITMQ_MANAGEMENT_PORT: z.coerce.number().default(15672),
  QUEUE_RABBITMQ_USER: z.string().default('backend-api'),
  QUEUE_RABBITMQ_PASS: z.string().default('backendapi123'),

  // ============================================
  // Auth — Keycloak
  // ============================================
  KEYCLOAK_PORT: z.coerce.number().default(8081),
  KEYCLOAK_ADMIN_USER: z.string().default('admin'),
  KEYCLOAK_ADMIN_PASSWORD: z.string().default('admin'),
  KEYCLOAK_DB_USER: z.string().default('keycloak'),
  KEYCLOAK_DB_PASSWORD: z.string().default('keycloak'),
  KEYCLOAK_REALM: z.string().default('BACKEND'),
  KEYCLOAK_CLIENT_ID: z.string().default('backend-api'),
  KEYCLOAK_CLIENT_SECRET: z.string().default('backend-api-secret'),
  KEYCLOAK_BASE_URL: z.string().default('http://localhost:8081'),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${issues}`);
  }
  return result.data;
}

export const env = loadEnv();
