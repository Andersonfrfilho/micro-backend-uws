# CLAUDE.md — micro-backend-uws

uWebSockets.js + Bun backend template. Performance comparison with `micro-backend-api` (NestJS + Fastify).

## Commands

```bash
# Development
bun run dev             # Watch mode (hot reload)
bun run start           # Production start

# Tests
bun run test:unit       # Unit tests (*.unit.spec.ts)
bun run test:unit:cov   # With coverage

# Database
bun run db:generate     # Generate Drizzle migration from schema changes
bun run db:migrate      # Run pending migrations
bun run db:studio       # Open Drizzle Studio (DB GUI)

# Benchmark
bun run benchmark       # Compare NestJS vs uWS (both must be running)

# Docker
make docker-up          # Start all services
make docker-down        # Stop all services
make docker-migrate     # Run migrations inside container
make docker-logs        # Tail API logs
```

## Architecture

**Stack:** uWebSockets.js (C++ HTTP) + Bun + Drizzle ORM + PostgreSQL + MongoDB + Redis + RabbitMQ + Keycloak

**Purpose:** Feature-equivalent of `micro-backend-api` (NestJS), built to compare performance under identical workloads.

### Module structure

```
src/
├── config/           # Zod env validation
├── core/
│   ├── errors/       # AppError + factory (Errors.*)
│   ├── http/         # readBody, parseJsonBody, sendJson, sendError
│   ├── middleware/   # cors, security-headers, rate-limit
│   ├── router.ts     # uWS router wrapper (applies middleware + error handling)
│   └── logger.ts     # Pino structured logger
├── providers/
│   ├── database/
│   │   ├── postgres/ # Drizzle + postgres.js (connection + schema + migrate)
│   │   └── mongo/    # MongoDB driver (notifications)
│   ├── cache/        # ioredis wrapper
│   └── queue/        # amqplib RabbitMQ producer
└── modules/
    ├── health/        # GET /health, /health/cache-test, /health/queue-test
    ├── user/          # POST /user, GET /user
    ├── pokemon/       # GET /pokemon, /pokemon/:id, /abilities, /species, /cache-demo
    └── notification/  # Full CRUD + mark-read (MongoDB)
```

### Route pattern

Each module has a `*.router.ts` that receives `TemplatedApp` and registers its routes using `Router` (wrapper around uWS that auto-applies middleware, logging, and error handling).

```ts
export function registerFooRoutes(app: TemplatedApp): void {
  const router = new Router(app, '/foo');
  router.get('', (res, req) => { ... });
  router.post('/:id', async (res, req) => { ... });
}
```

### uWS — key patterns

**Reading body** (MUST happen before any await):
```ts
const body = await parseJsonBody(res);  // from @core/http/request
```

**Sending responses** (use cork for batching writes):
```ts
sendJson(res, 200, data);   // handles res.cork() internally
sendError(res, error, url); // handles AppError and unknown errors
sendNoContent(res);
```

**Aborted requests**:
The `Router` wrapper sets `res.__aborted = true` on abort. All `sendJson`/`sendError` helpers check this before writing.

### No DI container

Use direct imports and factory functions. Providers are singletons via module-level `let` variables (lazy-initialized on first call).

```ts
// ✅ correct
import { cache } from '@providers/cache/redis';
await cache.get('key');

// ❌ not used — no @Inject or NestJS DI
```

### Validation

Use Zod instead of class-validator. Parse at the route handler level:

```ts
const parsed = mySchema.safeParse(body);
if (!parsed.success) {
  sendJson(res, 422, { code: 'VALIDATION_ERROR', details: parsed.error.issues });
  return;
}
```

### Logging

Always use structured `logger` from `@core/logger`:

```ts
logger.info({ message: 'User created', context: 'UserService.createUser', meta: { userId } });
logger.error({ message: 'Cache write error', context: 'UserService', meta: { error: err.message } });
```

### Error handling

Throw `AppError` or use `Errors.*` factories. The `Router` wrapper catches all thrown errors and calls `sendError`.

```ts
throw Errors.userNotFound();
throw Errors.conflict('CPF already registered');
throw Errors.validation('Invalid email', issues);
```

### Testing conventions

- Unit test files: `*.unit.spec.ts`
- Use `bun:test` (built-in — no jest needed)
- Mock providers at module boundaries, not internal implementation

## Performance comparison vs NestJS

Run `make docker-up` in **both** projects, then:

```bash
# Quick comparison (autocannon required: npm i -g autocannon)
autocannon -c 100 -d 10 http://localhost:3333/health   # NestJS
autocannon -c 100 -d 10 http://localhost:3334/health   # uWS+Bun

# Or use the built-in benchmark
bun run benchmark
```

Expected advantages of uWS+Bun:
- **Lower memory**: ~50-80MB vs ~200-400MB (NestJS)
- **Higher RPS**: uWS is a C++ HTTP server, minimal JS overhead
- **Lower latency**: No DI resolution overhead per request
- **Faster startup**: Bun starts in ~50ms vs ~2-4s (NestJS)
