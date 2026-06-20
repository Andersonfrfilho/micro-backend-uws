.PHONY: dev start build install test lint docker-up docker-down docker-logs docker-migrate docker-migrate-revert bench rinha rinha-no-docker rinha-keep rinha-health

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
# Detects bun or falls back to Node 24 --experimental-strip-types
BUN := $(shell command -v bun 2>/dev/null)
ifdef BUN
  RUN := bun run
else
  RUN := node --experimental-strip-types
endif

bench:
	$(RUN) benchmark/run.ts

# Full rinha: starts both projects, runs all scenarios, tears down, generates report
rinha:
	$(RUN) benchmark/rinha.ts

# Skip Docker lifecycle — services already running externally
rinha-no-docker:
	$(RUN) benchmark/rinha.ts --no-docker

# Keep containers alive after tests (useful for log inspection)
rinha-keep:
	$(RUN) benchmark/rinha.ts --no-teardown

# Quick single-scenario smoke test (no docker management)
rinha-health:
	$(RUN) benchmark/rinha.ts --no-docker --scenario health
