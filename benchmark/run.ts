/**
 * Simple HTTP benchmark comparing NestJS (port 3333) vs uWS (port 3334)
 *
 * Usage:
 *   bun run benchmark/run.ts
 *   bun run benchmark/run.ts --url http://localhost:3334/health --requests 10000 --concurrency 100
 *
 * Requires both servers to be running.
 * For production-grade benchmarks use: wrk, autocannon, or hey.
 *   autocannon -c 100 -d 10 http://localhost:3333/health
 *   autocannon -c 100 -d 10 http://localhost:3334/health
 */

interface BenchmarkConfig {
  name: string;
  url: string;
  requests: number;
  concurrency: number;
}

interface BenchmarkResult {
  name: string;
  url: string;
  totalRequests: number;
  success: number;
  errors: number;
  durationMs: number;
  rps: number;
  avgLatencyMs: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
}

async function runBenchmark(config: BenchmarkConfig): Promise<BenchmarkResult> {
  const { name, url, requests, concurrency } = config;
  const latencies: number[] = [];
  let success = 0;
  let errors = 0;

  console.log(`\n🔥 Benchmarking [${name}] ${url}`);
  console.log(`   ${requests} requests | ${concurrency} concurrent`);

  const start = performance.now();

  for (let batch = 0; batch < requests; batch += concurrency) {
    const batchSize = Math.min(concurrency, requests - batch);
    const promises = Array.from({ length: batchSize }, async () => {
      const t = performance.now();
      try {
        const res = await fetch(url);
        await res.text();
        if (res.ok) success++;
        else errors++;
      } catch {
        errors++;
      }
      latencies.push(performance.now() - t);
    });
    await Promise.all(promises);
  }

  const durationMs = performance.now() - start;
  latencies.sort((a, b) => a - b);

  const result: BenchmarkResult = {
    name,
    url,
    totalRequests: requests,
    success,
    errors,
    durationMs,
    rps: Math.round((requests / durationMs) * 1000),
    avgLatencyMs: latencies.reduce((a, b) => a + b, 0) / latencies.length,
    minLatencyMs: latencies[0],
    maxLatencyMs: latencies[latencies.length - 1],
    p95LatencyMs: latencies[Math.floor(latencies.length * 0.95)],
    p99LatencyMs: latencies[Math.floor(latencies.length * 0.99)],
  };

  return result;
}

function printResult(r: BenchmarkResult): void {
  console.log(`\n📊 Results — ${r.name}`);
  console.log(`   URL:          ${r.url}`);
  console.log(`   Requests:     ${r.totalRequests} (✅ ${r.success} / ❌ ${r.errors})`);
  console.log(`   Duration:     ${r.durationMs.toFixed(0)}ms`);
  console.log(`   RPS:          ${r.rps}`);
  console.log(`   Latency avg:  ${r.avgLatencyMs.toFixed(2)}ms`);
  console.log(`   Latency min:  ${r.minLatencyMs.toFixed(2)}ms`);
  console.log(`   Latency max:  ${r.maxLatencyMs.toFixed(2)}ms`);
  console.log(`   Latency p95:  ${r.p95LatencyMs.toFixed(2)}ms`);
  console.log(`   Latency p99:  ${r.p99LatencyMs.toFixed(2)}ms`);
}

function printComparison(nestjs: BenchmarkResult, uws: BenchmarkResult): void {
  const rpsGain = ((uws.rps - nestjs.rps) / nestjs.rps) * 100;
  const latencyGain = ((nestjs.avgLatencyMs - uws.avgLatencyMs) / nestjs.avgLatencyMs) * 100;

  console.log('\n' + '='.repeat(60));
  console.log('📈 COMPARISON SUMMARY');
  console.log('='.repeat(60));
  console.log(`  NestJS RPS:     ${nestjs.rps}`);
  console.log(`  uWS+Bun RPS:    ${uws.rps}`);
  console.log(`  RPS gain:       ${rpsGain > 0 ? '+' : ''}${rpsGain.toFixed(1)}%`);
  console.log(`  NestJS avg lat: ${nestjs.avgLatencyMs.toFixed(2)}ms`);
  console.log(`  uWS+Bun avg:    ${uws.avgLatencyMs.toFixed(2)}ms`);
  console.log(`  Latency gain:   ${latencyGain > 0 ? '-' : '+'}${Math.abs(latencyGain).toFixed(1)}%`);
  console.log('='.repeat(60));

  if (uws.rps > nestjs.rps) {
    console.log(`✅ uWS+Bun is ${rpsGain.toFixed(0)}% faster in RPS`);
  } else {
    console.log(`⚠️  NestJS is faster in this run — check server state`);
  }
}

// ─── CLI ──────────────────────────────────────────────────────────────────────
const args = Bun.argv.slice(2);
const getArg = (name: string, fallback: string) => {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const REQUESTS = Number(getArg('--requests', '5000'));
const CONCURRENCY = Number(getArg('--concurrency', '50'));
const WARMUP = 200;

async function main() {
  console.log('🚀 micro-backend Performance Benchmark');
  console.log(`   Requests: ${REQUESTS} | Concurrency: ${CONCURRENCY}`);

  const nestjsUrl = getArg('--nestjs-url', 'http://localhost:3333/health');
  const uwsUrl = getArg('--uws-url', 'http://localhost:3334/health');

  // Warmup
  console.log('\n⏳ Warming up both servers...');
  await Promise.allSettled([
    ...Array.from({ length: WARMUP }, () => fetch(nestjsUrl).catch(() => {})),
    ...Array.from({ length: WARMUP }, () => fetch(uwsUrl).catch(() => {})),
  ]);

  const nestjsResult = await runBenchmark({
    name: 'NestJS + Fastify',
    url: nestjsUrl,
    requests: REQUESTS,
    concurrency: CONCURRENCY,
  });

  // Brief pause between runs
  await new Promise((r) => setTimeout(r, 500));

  const uwsResult = await runBenchmark({
    name: 'uWS + Bun',
    url: uwsUrl,
    requests: REQUESTS,
    concurrency: CONCURRENCY,
  });

  printResult(nestjsResult);
  printResult(uwsResult);
  printComparison(nestjsResult, uwsResult);
}

main().catch(console.error);
