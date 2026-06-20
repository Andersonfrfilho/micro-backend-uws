import { eq } from 'drizzle-orm';
import { getDb } from '@providers/database/postgres/connection';
import { users, type User, type NewUser } from '@providers/database/postgres/schema';

export const userRepository = {
  async findById(id: string): Promise<User | undefined> {
    const [user] = await getDb().select().from(users).where(eq(users.id, id)).limit(1);
    return user;
  },

  async findByEmail(email: string): Promise<User | undefined> {
    const [user] = await getDb().select().from(users).where(eq(users.email, email)).limit(1);
    return user;
  },

  async findByCpf(cpf: string): Promise<User | undefined> {
    const [user] = await getDb().select().from(users).where(eq(users.cpf, cpf)).limit(1);
    return user;
  },

  async findAll(): Promise<User[]> {
    return getDb().select().from(users);
  },

  async create(data: NewUser): Promise<User> {
    const [created] = await getDb().insert(users).values(data).returning();
    return created;
  },

  async update(id: string, data: Partial<NewUser>): Promise<User | undefined> {
    const [updated] = await getDb()
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return updated;
  },

  async softDelete(id: string): Promise<void> {
    await getDb()
      .update(users)
      .set({ deletedAt: new Date(), active: false })
      .where(eq(users.id, id));
  },
};
