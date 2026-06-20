import { userRepository } from './user.repository';
import { type CreateUserInput } from './user.schema';
import { Errors } from '@core/errors/app-error';
import { cache } from '@providers/cache/redis';
import { producer } from '@providers/queue/rabbitmq';
import { logger } from '@core/logger';

export const userService = {
  async createUser(input: CreateUserInput) {
    const logCtx = 'UserService.createUser';

    const existing = await userRepository.findByEmail(input.email);
    if (existing) throw Errors.userAlreadyExists();

    const existingCpf = await userRepository.findByCpf(input.cpf);
    if (existingCpf) throw Errors.conflict('CPF already registered');

    const passwordHash = await Bun.password.hash(input.password, { algorithm: 'bcrypt', cost: 10 });

    const user = await userRepository.create({
      name: input.name,
      lastName: input.lastName,
      cpf: input.cpf,
      rg: input.rg,
      email: input.email,
      passwordHash,
      gender: input.gender,
      birthDate: input.birthDate,
      details: input.details ?? null,
    });

    logger.info({
      message: 'User created',
      context: logCtx,
      meta: { userId: user.id },
    });

    await producer.send('user.created', {
      body: { userId: user.id, email: user.email, name: user.name },
      metadata: { correlationId: user.id, source: 'user-service' },
    }).catch((err) => {
      logger.error({ message: 'Failed to publish user.created event', context: logCtx, meta: { error: err.message } });
    });

    return {
      id: user.id,
      name: user.name,
      lastName: user.lastName,
      email: user.email,
      cpf: user.cpf,
      active: user.active,
      createdAt: user.createdAt,
    };
  },

  async listUsers() {
    const logCtx = 'UserService.listUsers';
    const cacheKey = 'users:list';

    try {
      const cached = await cache.get<string>(cacheKey);
      if (cached) {
        const decoded = JSON.parse(Buffer.from(cached, 'base64').toString('utf8'));
        logger.info({ message: 'Users loaded from cache', context: logCtx });
        return { data: decoded, source: 'cache', timestamp: new Date().toISOString() };
      }
    } catch (err) {
      logger.error({ message: 'Cache read error', context: logCtx, meta: { error: String(err) } });
    }

    logger.info({ message: 'Loading users from database', context: logCtx });
    const users = await userRepository.findAll();

    try {
      const encoded = Buffer.from(JSON.stringify(users)).toString('base64');
      await cache.set(cacheKey, encoded, 300);
      logger.info({ message: 'Users cached for 5 minutes', context: logCtx });
    } catch (err) {
      logger.error({ message: 'Cache write error', context: logCtx, meta: { error: String(err) } });
    }

    return { data: users, source: 'database', timestamp: new Date().toISOString() };
  },
};
