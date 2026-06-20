import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { env } from '@config/env';
import { logger } from '@core/logger';
import * as schema from './schema';

let sql: postgres.Sql | null = null;
let db: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function getPostgresClient(): postgres.Sql {
  if (!sql) {
    sql = postgres({
      host: env.DATABASE_POSTGRES_HOST,
      port: env.DATABASE_POSTGRES_PORT,
      database: env.DATABASE_POSTGRES_NAME,
      username: env.DATABASE_POSTGRES_USER,
      password: env.DATABASE_POSTGRES_PASSWORD,
      max: 20,
      idle_timeout: 30,
      connect_timeout: 10,
      onnotice: env.DATABASE_POSTGRES_LOGGING ? (msg) => console.log(msg) : undefined,
    });
  }
  return sql;
}

export function getDb(): ReturnType<typeof drizzle<typeof schema>> {
  if (!db) {
    db = drizzle(getPostgresClient(), {
      schema,
      logger: env.DATABASE_POSTGRES_LOGGING,
    });
  }
  return db;
}

export async function connectPostgres(): Promise<void> {
  try {
    const client = getPostgresClient();
    await client`SELECT 1`;
    logger.info({ message: 'PostgreSQL connected', context: 'PostgresConnection' });
  } catch (error) {
    logger.error({
      message: 'PostgreSQL connection failed',
      context: 'PostgresConnection',
      meta: { error: String(error) },
    });
    throw error;
  }
}

export async function disconnectPostgres(): Promise<void> {
  if (sql) {
    await sql.end();
    sql = null;
    db = null;
    logger.info({ message: 'PostgreSQL disconnected', context: 'PostgresConnection' });
  }
}
