import { userRepository, phoneRepository, addressRepository, userAddressRepository } from './user.repository';
import { type CreateUserInput } from './user.schema';
import { Errors } from '@core/errors/app-error';
import { cache } from '@providers/cache/redis';
import { producer } from '@providers/queue/rabbitmq';
import { logger } from '@core/logger';
import { withTransaction } from '@core/unit-of-work';
import { recordAudit } from '@core/audit';
import { password } from '@core/password';

export const userService = {
  async createUser(input: CreateUserInput) {
    const logCtx = 'UserService.createUser';

    // Parallel existence checks (outside transaction — read-only, no lock needed)
    const [existingEmail, existingCpf] = await Promise.all([
      userRepository.findByEmail(input.email),
      userRepository.findByCpf(input.cpf),
    ]);
    if (existingEmail) throw Errors.userAlreadyExists();
    if (existingCpf) throw Errors.conflict('CPF already registered');

    /**
     * Unit of Work: wraps user + phone + address + userAddress in one transaction.
     *
     * NestJS equivalent (Scope.REQUEST):
     *   const qr = this.unitOfWork.getQueryRunner();
     *   await qr.startTransaction();
     *   try {
     *     await this.userRepo.createWithRunner(qr, ...);
     *     await this.phoneRepo.createWithRunner(qr, ...);
     *     await qr.commitTransaction();
     *   } catch {
     *     await qr.rollbackTransaction();
     *   }
     *
     * Here: withTransaction() stores the Drizzle tx in AsyncLocalStorage.
     * All repository calls inside automatically use it via getDbOrTx().
     * No viral scoping. No re-instantiation. No queryRunner passed as param.
     */
    const user = await withTransaction(async () => {
      const passwordHash = await password.hash(input.password);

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

      // Phone — same transaction, atomic with user creation
      if (input.phone) {
        await phoneRepository.create({
          userId: user.id,
          number: input.phone.number,
          type: input.phone.type,
        });
      }

      // Address — same transaction
      if (input.address) {
        const address = await addressRepository.create({
          street: input.address.street,
          number: input.address.number,
          city: input.address.city,
          state: input.address.state,
          zipCode: input.address.zipCode,
          country: input.address.country ?? 'BR',
        });
        await userAddressRepository.link(user.id, address.id, 'RESIDENTIAL');
      }

      return user;
    });

    logger.info({
      message: 'User created',
      context: logCtx,
      meta: { userId: user.id },
    });

    /**
     * Audit entry recorded in request-scoped accumulator.
     * NestJS equivalent: this.auditService.record(...)
     * Flushed as a single batch to RabbitMQ at end of request by Router wrapper.
     * No per-action network round trip.
     */
    recordAudit({
      action: 'USER_CREATED',
      entity: 'User',
      entityId: user.id,
      after: { email: user.email, name: user.name, cpf: user.cpf },
    });

    // Domain events — fire-and-forget (non-transactional, best-effort)
    Promise.allSettled([
      producer.send('email.notifications', {
        body: { type: 'user-welcome', userId: user.id, email: user.email, name: user.name },
        metadata: { correlationId: `welcome-${user.id}`, source: 'user-service' },
      }, { exchange: 'notifications' }),

      producer.sendDelayed('risk.analysis', {
        body: { type: 'risk-analysis', userId: user.id, email: user.email },
        metadata: { correlationId: `risk-${user.id}`, source: 'user-service' },
      }, 30_000),

      producer.send('crm.sync', {
        body: { type: 'crm-user-sync', userId: user.id, email: user.email, name: user.name },
        metadata: { correlationId: `crm-${user.id}`, source: 'user-service' },
      }, { exchange: 'integration' }),
    ]).then((results) => {
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length > 0) {
        logger.error({ message: `${failed.length} domain events failed`, context: logCtx });
      }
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
