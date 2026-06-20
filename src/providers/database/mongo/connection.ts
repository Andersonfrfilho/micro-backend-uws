import { MongoClient, type Db } from 'mongodb';
import { env } from '@config/env';
import { logger } from '@core/logger';

let client: MongoClient | null = null;
let database: Db | null = null;

function buildMongoUri(): string {
  if (env.MONGO_URI) return env.MONGO_URI;
  return `mongodb://${env.DATABASE_MONGO_USERNAME}:${env.DATABASE_MONGO_PASSWORD}@${env.DATABASE_MONGO_HOST}:${env.DATABASE_MONGO_PORT}/${env.DATABASE_MONGO_NAME}?authSource=admin`;
}

export async function connectMongo(): Promise<void> {
  try {
    const uri = buildMongoUri();
    client = new MongoClient(uri, {
      maxPoolSize: 10,
      minPoolSize: 2,
      serverSelectionTimeoutMS: 5000,
    });
    await client.connect();
    database = client.db(env.DATABASE_MONGO_NAME);
    logger.info({ message: 'MongoDB connected', context: 'MongoConnection' });
  } catch (error) {
    logger.error({
      message: 'MongoDB connection failed',
      context: 'MongoConnection',
      meta: { error: String(error) },
    });
    throw error;
  }
}

export function getMongoDB(): Db {
  if (!database) throw new Error('MongoDB not connected. Call connectMongo() first.');
  return database;
}

export async function disconnectMongo(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    database = null;
    logger.info({ message: 'MongoDB disconnected', context: 'MongoConnection' });
  }
}
