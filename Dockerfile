FROM oven/bun:1.2-alpine AS builder

WORKDIR /app

COPY package.json bun.lockb* ./
RUN bun install --frozen-lockfile --production

COPY tsconfig.json ./
COPY src ./src
COPY drizzle ./drizzle

RUN bun build src/main.ts --outdir dist --target bun --minify

# ──────────────────────────────────────────────
FROM oven/bun:1.2-alpine AS runner

WORKDIR /app

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/drizzle ./drizzle

ENV NODE_ENV=production

EXPOSE 3334

CMD ["bun", "run", "dist/main.js"]
