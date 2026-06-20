import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/providers/database/postgres/schema.ts',
  out: './drizzle/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    host: Bun.env.DATABASE_POSTGRES_HOST ?? 'localhost',
    port: Number(Bun.env.DATABASE_POSTGRES_PORT ?? 5432),
    database: Bun.env.DATABASE_POSTGRES_NAME ?? 'backend_database_postgres',
    user: Bun.env.DATABASE_POSTGRES_USER ?? 'postgres',
    password: Bun.env.DATABASE_POSTGRES_PASSWORD ?? '',
    ssl: false,
  },
  verbose: true,
  strict: true,
});
