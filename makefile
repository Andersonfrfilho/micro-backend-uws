.PHONY: dev start build install test lint docker-up docker-down docker-logs docker-migrate docker-migrate-revert

# ─── Local ────────────────────────────────────────────────────────────────────
install:
	bun install

dev:
	bun run dev

start:
	bun run start

build:
	bun run build

test:
	bun run test:unit

lint:
	bun run lint

# ─── Database ─────────────────────────────────────────────────────────────────
db-generate:
	bun run db:generate

db-migrate:
	bun run db:migrate

db-studio:
	bun run db:studio

# ─── Docker ───────────────────────────────────────────────────────────────────
docker-up:
	docker compose up -d

docker-down:
	docker compose down

docker-logs:
	docker compose logs -f api

docker-build:
	docker compose build

docker-migrate:
	docker compose exec api bun run db:migrate

docker-migrate-revert:
	@echo "Use drizzle-kit to manage migrations manually"

docker-shell:
	docker compose exec api sh

# ─── Benchmark ────────────────────────────────────────────────────────────────
bench:
	bun run benchmark
