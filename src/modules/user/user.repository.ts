import { eq } from 'drizzle-orm';
import { users, phones, addresses, userAddresses, type User, type NewUser, type NewPhone, type Phone, type NewAddress, type Address } from '@providers/database/postgres/schema';
import { withRequestCache, trackDbQuery } from '@core/request-cache';
import { getDbOrTx } from '@core/unit-of-work';

/**
 * All queries route through getDbOrTx():
 *   - Outside withTransaction() → uses the regular pool connection
 *   - Inside withTransaction()  → uses the active Drizzle tx (same as
 *     NestJS repositories using QueryRunner from the Scope.REQUEST UnitOfWork)
 *
 * Result: user + phone + address + userAddress are created atomically
 * without viral scope contamination.
 */
export const userRepository = {
  async findById(id: string): Promise<User | undefined> {
    return withRequestCache(`user:${id}`, async () => {
      trackDbQuery();
      const [user] = await getDbOrTx().select().from(users).where(eq(users.id, id)).limit(1);
      return user;
    });
  },

  async findByEmail(email: string): Promise<User | undefined> {
    trackDbQuery();
    const [user] = await getDbOrTx().select().from(users).where(eq(users.email, email)).limit(1);
    return user;
  },

  async findByCpf(cpf: string): Promise<User | undefined> {
    trackDbQuery();
    const [user] = await getDbOrTx().select().from(users).where(eq(users.cpf, cpf)).limit(1);
    return user;
  },

  async findAll(): Promise<User[]> {
    trackDbQuery();
    return getDbOrTx().select().from(users);
  },

  async create(data: NewUser): Promise<User> {
    trackDbQuery();
    const [created] = await getDbOrTx().insert(users).values(data).returning();
    return created;
  },

  async update(id: string, data: Partial<NewUser>): Promise<User | undefined> {
    trackDbQuery();
    const [updated] = await getDbOrTx()
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return updated;
  },

  async softDelete(id: string): Promise<void> {
    trackDbQuery();
    await getDbOrTx()
      .update(users)
      .set({ deletedAt: new Date(), active: false })
      .where(eq(users.id, id));
  },
};

export const phoneRepository = {
  async create(data: NewPhone): Promise<Phone> {
    trackDbQuery();
    const [created] = await getDbOrTx().insert(phones).values(data).returning();
    return created;
  },

  async findByUserId(userId: string): Promise<Phone[]> {
    trackDbQuery();
    return getDbOrTx().select().from(phones).where(eq(phones.userId, userId));
  },
};

export const addressRepository = {
  async create(data: NewAddress): Promise<Address> {
    trackDbQuery();
    const [created] = await getDbOrTx().insert(addresses).values(data).returning();
    return created;
  },
};

export const userAddressRepository = {
  async link(userId: string, addressId: string, type: string): Promise<void> {
    trackDbQuery();
    await getDbOrTx().insert(userAddresses).values({ userId, addressId, type });
  },
};
