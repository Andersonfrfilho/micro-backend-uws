import { getDb } from '@providers/database/postgres/connection';
import { getRequestContext } from './request-context';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { PgTransaction } from 'drizzle-orm/pg-core';
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';
import * as schema from '@providers/database/postgres/schema';

/**
 * NestJS equivalent: @Injectable({ scope: Scope.REQUEST }) UnitOfWork
 *
 * In NestJS with Scope.REQUEST:
 *   - UnitOfWork is re-instantiated for every request
 *   - Holds a TypeORM QueryRunner with an open transaction
 *   - Every repository that injects UnitOfWork also becomes Scope.REQUEST (viral scoping)
 *   - UserService → UserUseCase → UserRepo → UnitOfWork = entire chain re-instantiated
 *
 * Here (uWS + AsyncLocalStorage):
 *   - Zero re-instantiation — transaction stored in the request context Map
 *   - Repositories read from context without being "infected" by scope
 *   - No viral scoping — all repos stay as plain functions (effectively singletons)
 *   - Drizzle tx is type-safe and composable
 *
 * Usage:
 *   await withTransaction(async () => {
 *     const user = await userRepository.create(...);       // uses tx automatically
 *     const phone = await phoneRepository.create(...);     // uses same tx
 *     await addressRepository.create(...);                 // uses same tx
 *   });
 *   // If any step throws → entire transaction is rolled back atomically
 */

export type DrizzleTx = PgTransaction<
  PostgresJsQueryResultHKT,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

export function getActiveTransaction(): DrizzleTx | undefined {
  return getRequestContext()?.cache.get('db:transaction') as DrizzleTx | undefined;
}

export function getDbOrTx(): ReturnType<typeof getDb> | DrizzleTx {
  return getActiveTransaction() ?? getDb();
}

export async function withTransaction<T>(fn: () => Promise<T>): Promise<T> {
  const ctx = getRequestContext();

  // If already inside a transaction (nested call), reuse it
  if (ctx?.cache.has('db:transaction')) {
    return fn();
  }

  return getDb().transaction(async (tx) => {
    ctx?.cache.set('db:transaction', tx);
    try {
      const result = await fn();
      return result;
    } finally {
      ctx?.cache.delete('db:transaction');
    }
  });
}
