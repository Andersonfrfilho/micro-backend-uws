/**
 * Benchmark: NestJS+Fastify (3333) vs uWebSockets.js+Bun (3334)
 *
 * Pré-requisitos:
 *   - Ambos os servidores rodando com MESMA infraestrutura (docker-compose)
 *   - Banco seeded com dados reais
 *
 * Para benchmark mais preciso use autocannon (externo ao processo):
 *   npx autocannon -c 100 -d 15 --renderStatusCodes http://localhost:3333/health
 *   npx autocannon -c 100 -d 15 --renderStatusCodes http://localhost:3334/health
 *
 * O que cada teste mede:
 *   health    → puro overhead de framework (sem I/O) — CPU bound
 *   user-list → Redis cache hit — I/O bound (rede local)
 *   pokemon   → External HTTP + Redis cache — I/O externo
 *   user-post → Zod/class-validator + Drizzle/TypeORM write + RabbitMQ — full stack
 *
 * Desafios de medição:
 *   - JIT warmup: Node.js precisa de ~500 req de aquecimento para estabilizar o JIT
 *   - GC pauses: V8 (Node.js) vs JavaScriptCore (Bun) têm perfis de GC diferentes
 *   - Recurso compartilhado: Postgres/Redis/RabbitMQ são o mesmo processo — ambos competem
 *   - Benchmark tool bias: usar fetch() do próprio Bun favorece Bun; use autocannon externo
 *   - p99 vs avg: para APIs reais o p99 importa mais que a média
 */

interface BenchmarkResult {
  name: string;
  endpoint: string;
  totalRequests: number;
  success: number;
  errors: number;
  durationMs: number;
  rps: number;
  avgLatencyMs: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
}

interface BenchmarkConfig {
  name: string;
  url: string;
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  requests: number;
  concurrency: number;
}

async function runBenchmark(config: BenchmarkConfig): Promise<BenchmarkResult> {
  const { name, url, method = 'GET', body, headers = {}, requests, concurrency } = config;
  const latencies: number[] = [];
  let success = 0;
  let errors = 0;

  for (let batch = 0; batch < requests; batch += concurrency) {
    const batchSize = Math.min(concurrency, requests - batch);
    await Promise.all(
      Array.from({ length: batchSize }, async () => {
        const t = performance.now();
        try {
          const res = await fetch(url, {
            method,
            headers: { 'Content-Type': 'application/json', ...headers },
            body: body ? JSON.stringify(body) : undefined,
          });
          await res.text();
          res.ok ? success++ : errors++;
        } catch {
          errors++;
        }
        latencies.push(performance.now() - t);
      }),
    );
  }

  latencies.sort((a, b) => a - b);
  const p = (pct: number) => latencies[Math.floor(latencies.length * pct)] ?? 0;

  return {
    name,
    endpoint: `${method} ${url}`,
    totalRequests: requests,
    success,
    errors,
    durationMs: latencies.reduce((a, b) => a + b, 0),
    rps: Math.round((success / latencies.reduce((a, b) => a + b, 0)) * 1000 * requests),
    avgLatencyMs: latencies.reduce((a, b) => a + b, 0) / latencies.length,
    minLatencyMs: latencies[0] ?? 0,
    maxLatencyMs: latencies[latencies.length - 1] ?? 0,
    p50LatencyMs: p(0.5),
    p95LatencyMs: p(0.95),
    p99LatencyMs: p(0.99),
  };
}

function box(title: string, rows: [string, string][]): void {
  const maxKey = Math.max(...rows.map(([k]) => k.length));
  const maxVal = Math.max(...rows.map(([, v]) => v.length));
  const width = maxKey + maxVal + 5;
  console.log(`\n┌${'─'.repeat(width)}┐`);
  console.log(`│ ${title.padEnd(width - 2)} │`);
  console.log(`├${'─'.repeat(width)}┤`);
  for (const [k, v] of rows) {
    console.log(`│ ${k.padEnd(maxKey)}  ${v.padStart(maxVal)} │`);
  }
  console.log(`└${'─'.repeat(width)}┘`);
}

function printResult(r: BenchmarkResult): void {
  box(`${r.name}  —  ${r.endpoint}`, [
    ['Requests', `${r.success}/${r.totalRequests} ✅  ${r.errors} ❌`],
    ['RPS', String(r.rps)],
    ['Avg latency', `${r.avgLatencyMs.toFixed(2)}ms`],
    ['p50 latency', `${r.p50LatencyMs.toFixed(2)}ms`],
    ['p95 latency', `${r.p95LatencyMs.toFixed(2)}ms`],
    ['p99 latency', `${r.p99LatencyMs.toFixed(2)}ms`],
    ['Min / Max', `${r.minLatencyMs.toFixed(2)}ms / ${r.maxLatencyMs.toFixed(2)}ms`],
  ]);
}

function printComparison(label: string, baseline: BenchmarkResult, challenger: BenchmarkResult): void {
  const rpsGain = ((challenger.rps - baseline.rps) / baseline.rps) * 100;
  const p99Gain = ((baseline.p99LatencyMs - challenger.p99LatencyMs) / baseline.p99LatencyMs) * 100;
  const p95Gain = ((baseline.p95LatencyMs - challenger.p95LatencyMs) / baseline.p95LatencyMs) * 100;

  console.log(`\n${'═'.repeat(56)}`);
  console.log(`  COMPARISON — ${label}`);
  console.log(`${'═'.repeat(56)}`);
  console.log(`  RPS      NestJS: ${baseline.rps.toString().padStart(6)}  |  uWS: ${challenger.rps.toString().padStart(6)}  →  ${rpsGain > 0 ? '+' : ''}${rpsGain.toFixed(1)}%`);
  console.log(`  p95 lat  NestJS: ${baseline.p95LatencyMs.toFixed(1).padStart(6)}ms  |  uWS: ${challenger.p95LatencyMs.toFixed(1).padStart(6)}ms  →  ${p95Gain > 0 ? '-' : '+'}${Math.abs(p95Gain).toFixed(1)}% latency`);
  console.log(`  p99 lat  NestJS: ${baseline.p99LatencyMs.toFixed(1).padStart(6)}ms  |  uWS: ${challenger.p99LatencyMs.toFixed(1).padStart(6)}ms  →  ${p99Gain > 0 ? '-' : '+'}${Math.abs(p99Gain).toFixed(1)}% latency`);

  if (challenger.rps > baseline.rps) {
    console.log(`  ✅ uWS+Bun ${rpsGain.toFixed(0)}% mais rápido em RPS`);
  } else {
    console.log(`  ⚠️  NestJS venceu neste endpoint — checar estado dos servidores`);
  }
  console.log(`${'═'.repeat(56)}`);
}

// ─── Suites de teste ─────────────────────────────────────────────────────────

interface Suite {
  label: string;
  nestjs: BenchmarkConfig;
  uws: BenchmarkConfig;
}

const REQUESTS = Number(Bun.argv[Bun.argv.indexOf('--requests') + 1] ?? 3000);
const CONCURRENCY = Number(Bun.argv[Bun.argv.indexOf('--concurrency') + 1] ?? 50);
const NESTJS_BASE = Bun.argv[Bun.argv.indexOf('--nestjs') + 1] ?? 'http://localhost:3333';
const UWS_BASE = Bun.argv[Bun.argv.indexOf('--uws') + 1] ?? 'http://localhost:3334';
const WARMUP = 300;

const SUITES: Suite[] = [
  {
    label: '1. CPU-bound — puro overhead de framework (sem I/O)',
    nestjs: { name: 'NestJS', url: `${NESTJS_BASE}/health`, requests: REQUESTS, concurrency: CONCURRENCY },
    uws: { name: 'uWS+Bun', url: `${UWS_BASE}/health`, requests: REQUESTS, concurrency: CONCURRENCY },
  },
  {
    label: '2. I/O bound — leitura de cache Redis (rede local ~0.1ms)',
    nestjs: { name: 'NestJS', url: `${NESTJS_BASE}/user`, requests: REQUESTS, concurrency: CONCURRENCY },
    uws: { name: 'uWS+Bun', url: `${UWS_BASE}/user`, requests: REQUESTS, concurrency: CONCURRENCY },
  },
  {
    label: '3. HTTP externo + cache — PokeAPI via Redis',
    nestjs: { name: 'NestJS', url: `${NESTJS_BASE}/pokemon/pikachu`, requests: Math.floor(REQUESTS / 2), concurrency: CONCURRENCY },
    uws: { name: 'uWS+Bun', url: `${UWS_BASE}/pokemon/pikachu`, requests: Math.floor(REQUESTS / 2), concurrency: CONCURRENCY },
  },
  {
    label: '4. Full stack — validação + Postgres write + RabbitMQ',
    nestjs: {
      name: 'NestJS',
      url: `${NESTJS_BASE}/user`,
      method: 'POST',
      body: {
        name: 'Benchmark',
        lastName: 'User',
        cpf: `${Date.now()}`.slice(-11),
        rg: `${Date.now()}`.slice(-9),
        email: `bench-${Date.now()}@test.com`,
        password: 'Bench@1234',
        gender: 'other',
        birthDate: '1990-01-01',
      },
      requests: Math.floor(REQUESTS / 5),
      concurrency: Math.floor(CONCURRENCY / 5),
    },
    uws: {
      name: 'uWS+Bun',
      url: `${UWS_BASE}/user`,
      method: 'POST',
      body: {
        name: 'Benchmark',
        lastName: 'User',
        cpf: `${Date.now() + 1}`.slice(-11),
        rg: `${Date.now() + 1}`.slice(-9),
        email: `bench-uws-${Date.now()}@test.com`,
        password: 'Bench@1234',
        gender: 'other',
        birthDate: '1990-01-01',
      },
      requests: Math.floor(REQUESTS / 5),
      concurrency: Math.floor(CONCURRENCY / 5),
    },
  },
];

// ─── Main ─────────────────────────────────────────────────────────────────────

async function warmup(urls: string[]): Promise<void> {
  console.log(`\n⏳ Warming up ${WARMUP} req/server (JIT stabilization)...`);
  await Promise.allSettled(
    urls.flatMap((url) => Array.from({ length: WARMUP }, () => fetch(url).catch(() => {}))),
  );
  console.log('   Done.');
}

async function main() {
  console.log('\n🚀 micro-backend Performance Benchmark');
  console.log(`   Requests: ${REQUESTS} | Concurrency: ${CONCURRENCY}`);
  console.log(`   NestJS: ${NESTJS_BASE}  |  uWS+Bun: ${UWS_BASE}`);
  console.log('\n⚠️  Aviso: use autocannon/wrk para benchmark de produção (externo ao processo)');
  console.log('   npx autocannon -c 100 -d 15 ' + NESTJS_BASE + '/health');
  console.log('   npx autocannon -c 100 -d 15 ' + UWS_BASE + '/health');

  await warmup([`${NESTJS_BASE}/health`, `${UWS_BASE}/health`]);

  const summary: Array<{ label: string; rpsGain: number; p99Gain: number }> = [];

  for (const suite of SUITES) {
    console.log(`\n\n${'─'.repeat(56)}`);
    console.log(`${suite.label}`);
    console.log(`${'─'.repeat(56)}`);

    const nestjsResult = await runBenchmark(suite.nestjs);
    await new Promise((r) => setTimeout(r, 300)); // GC pause entre runs
    const uwsResult = await runBenchmark(suite.uws);

    printResult(nestjsResult);
    printResult(uwsResult);
    printComparison(suite.label.split('—')[0].trim(), nestjsResult, uwsResult);

    summary.push({
      label: suite.label.split('—')[0].trim(),
      rpsGain: ((uwsResult.rps - nestjsResult.rps) / nestjsResult.rps) * 100,
      p99Gain: ((nestjsResult.p99LatencyMs - uwsResult.p99LatencyMs) / nestjsResult.p99LatencyMs) * 100,
    });
  }

  console.log('\n\n' + '═'.repeat(56));
  console.log('  RESUMO FINAL');
  console.log('═'.repeat(56));
  for (const s of summary) {
    const rpsSign = s.rpsGain > 0 ? '+' : '';
    const latSign = s.p99Gain > 0 ? '-' : '+';
    console.log(
      `  ${s.label.padEnd(12)}  RPS: ${rpsSign}${s.rpsGain.toFixed(0).padStart(4)}%  |  p99: ${latSign}${Math.abs(s.p99Gain).toFixed(0).padStart(3)}% latency`,
    );
  }
  console.log('═'.repeat(56));

  console.log(`
📝 Legenda dos testes:
   1. CPU-bound  → mede overhead puro do framework (sem I/O)
                   Esperado: uWS vence ~3-5x (sem RxJS, sem reflect-metadata)
   2. Redis      → mede I/O bound (cache local)
                   Esperado: uWS vence ~1.5-2x (Pino vs Winston tem mais impacto)
   3. HTTP ext.  → mede cache hit e latência de rede externa
                   Esperado: uWS vence ~1.2-1.5x (gargalo é a rede)
   4. Full stack → mede Zod vs class-validator + Drizzle vs TypeORM + RabbitMQ
                   Esperado: uWS vence ~2-3x (Drizzle é muito mais leve que TypeORM)

⚠️  Desafios de medição (leia antes de tirar conclusões):
   • JIT: Node.js V8 tem JIT mais maduro para código quente — warmup é essencial
   • GC: V8 e JavaScriptCore têm padrões de GC diferentes (V8 melhor para high-throughput)
   • Recurso compartilhado: Postgres/Redis são os mesmos processos para ambos
   • Measurement tool: este script usa Bun fetch (pode favorecer Bun) — use autocannon
   • Concorrência: uWS é single-thread (C++ event loop), NestJS usa libuv multi-thread
   • Memory: cheque RSS com \`docker stats\` — essa é a diferença mais dramática
`);
}

main().catch(console.error);
