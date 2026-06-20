import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { env } from '@config/env';
import { logger } from '@core/logger';

async function runMigrations() {
  logger.info({ message: 'Running migrations...', context: 'Migrate' });

  const sql = postgres({
    host: env.DATABASE_POSTGRES_HOST,
    port: env.DATABASE_POSTGRES_PORT,
    database: env.DATABASE_POSTGRES_NAME,
    username: env.DATABASE_POSTGRES_USER,
    password: env.DATABASE_POSTGRES_PASSWORD,
    max: 1,
  });

  const db = drizzle(sql);

  await migrate(db, { migrationsFolder: './drizzle/migrations' });

  logger.info({ message: 'Migrations completed', context: 'Migrate' });

  await sql.end();
}

runMigrations().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
