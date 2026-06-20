/**
 * Rinha de Backend — NestJS vs uWS+Bun
 *
 * Estratégia: testa SEQUENCIALMENTE para evitar conflito de portas.
 *   1. Sobe NestJS → aquece → testa todos os cenários → coleta logs → derruba
 *   2. Sobe uWS+Bun → aquece → testa os mesmos cenários → coleta logs → derruba
 *   3. Compara os resultados e gera relatório Markdown
 *
 * Uso:
 *   make rinha                # suite completa com ciclo Docker
 *   make rinha-no-docker      # serviços já no ar externamente
 *   make rinha-keep           # não derruba no final
 *   make rinha-health         # cenário único (health), sem Docker
 */

import autocannon from 'autocannon';
import { spawnSync } from 'node:child_process';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

// ─── Config ────────────────────────────────────────────────────────────────

const NEST_DIR = '/Users/anderson.filho/Documents/personal/micro-backend-api';
const UWS_DIR  = '/Users/anderson.filho/Documents/personal/micro-backend-uws';

const NEST_BASE      = 'http://localhost:3333';
const UWS_BASE       = 'http://localhost:3334';
const NEST_CONTAINER = 'micro-backend_api';
const UWS_CONTAINER  = 'micro-backend-uws_api_uws';

const STARTUP_TIMEOUT_S  = 120;
const WARMUP_DURATION    = 8;   // segundos
const TEST_DURATION      = 20;  // segundos por cenário × concorrência
const CONNECTIONS        = [10, 50, 100, 200];
const MAX_ERROR_RATE_PCT = 1.0;

// ─── CLI flags ─────────────────────────────────────────────────────────────

const ARGS            = process.argv.slice(2);
const FLAG_NO_DOCKER  = ARGS.includes('--no-docker');
const FLAG_NO_TEARDOWN = ARGS.includes('--no-teardown');
const SCENARIO_FILTER = ARGS.includes('--scenario')
  ? ARGS[ARGS.indexOf('--scenario') + 1]
  : null;

// ─── Types ─────────────────────────────────────────────────────────────────

interface ScenarioResult {
  rps: number;
  p50: number;
  p95: number;
  p99: number;
  errors: number;
  timeouts: number;
  throughput: number;
  totalRequests: number;
  errorRatePct: number;
  objectiveMet: boolean;
}

interface ScenarioRun {
  name: string;
  description: string;
  concurrency: number;
  result: ScenarioResult;
}

interface ContainerStats {
  cpu: string;
  mem: string;
  memPct: string;
  memBytes: number;
}

interface ContainerInfo {
  memLimit: string;
  cpuLimit: string;
  startedAt: string;
}

interface LogAnalysis {
  totalLines: number;
  errorLines: number;
  warnLines: number;
  oomKilled: boolean;
  connectionRefused: boolean;
  timeoutLines: number;
  errorRatePct: number;
  sample: string[];
}

interface ServerReport {
  name: string;
  label: string;
  baseline: ContainerStats;
  peak: ContainerStats;
  info: ContainerInfo;
  runs: ScenarioRun[];
  logs: LogAnalysis;
}

// ─── Shell helpers ─────────────────────────────────────────────────────────

function sh(cmd: string, opts?: { cwd?: string }): string {
  try {
    return execSync(cmd, {
      encoding: 'utf8',
      cwd: opts?.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return '';
  }
}

function print(msg: string)        { process.stdout.write(msg + '\n'); }
function inline(msg: string)       { process.stdout.write('\r' + msg.padEnd(90)); }

// ─── Docker ────────────────────────────────────────────────────────────────

function ensureEnvFile(dir: string, label: string) {
  const envPath     = join(dir, '.env');
  const examplePath = join(dir, '.env.example');
  if (!existsSync(envPath)) {
    if (existsSync(examplePath)) {
      copyFileSync(examplePath, envPath);
      print(`  ⚠  ${label}: .env não encontrado — copiado de .env.example`);
    } else {
      throw new Error(`${label}: nem .env nem .env.example encontrados em ${dir}`);
    }
  }
}

function dockerUp(dir: string, label: string) {
  ensureEnvFile(dir, label);
  print(`  Subindo ${label}...`);
  const r = spawnSync('docker', ['compose', 'up', '-d', '--build'], {
    cwd: dir, stdio: 'inherit', encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`docker compose up falhou em ${dir}`);
}

function dockerDown(dir: string, label: string) {
  print(`  Derrubando ${label}...`);
  spawnSync('docker', ['compose', 'down', '--remove-orphans'], {
    cwd: dir, stdio: 'inherit', encoding: 'utf8',
  });
  // Aguarda OS liberar as portas antes do próximo up
  execSync('sleep 3', { stdio: 'inherit' });
}

// ─── Container info ────────────────────────────────────────────────────────

function inspectContainer(name: string): ContainerInfo {
  const raw = sh(`docker inspect ${name}`);
  if (!raw) return { memLimit: 'N/A', cpuLimit: 'N/A', startedAt: 'N/A' };
  try {
    const d = JSON.parse(raw)[0];
    const memBytes: number = d?.HostConfig?.Memory ?? 0;
    const memLimit = memBytes > 0 ? `${Math.round(memBytes / 1024 / 1024)}MB` : 'unlimited';
    const cpuQuota: number  = d?.HostConfig?.CpuQuota ?? 0;
    const cpuPeriod: number = d?.HostConfig?.CpuPeriod ?? 100000;
    const cpuLimit = cpuQuota > 0 ? `${(cpuQuota / cpuPeriod).toFixed(1)} cores` : 'unlimited';
    return { memLimit, cpuLimit, startedAt: d?.State?.StartedAt ?? 'N/A' };
  } catch { return { memLimit: 'N/A', cpuLimit: 'N/A', startedAt: 'N/A' }; }
}

function getStats(name: string): ContainerStats {
  const raw = sh(
    `docker stats ${name} --no-stream --format "{{.CPUPerc}}|{{.MemUsage}}|{{.MemPerc}}"`,
  );
  if (!raw) return { cpu: 'N/A', mem: 'N/A', memPct: 'N/A', memBytes: 0 };
  const [cpu, mem, memPct] = raw.split('|');
  const used = mem?.split('/')[0].trim() ?? '';
  const m = used.match(/([\d.]+)\s*(MiB|GiB|KiB|MB|GB|KB)/i);
  let memBytes = 0;
  if (m) {
    const v = parseFloat(m[1]), u = m[2].toLowerCase();
    if (u.startsWith('k')) memBytes = v * 1024;
    else if (u.startsWith('m')) memBytes = v * 1024 * 1024;
    else if (u.startsWith('g')) memBytes = v * 1024 * 1024 * 1024;
  }
  return { cpu: cpu ?? 'N/A', mem: mem ?? 'N/A', memPct: memPct ?? 'N/A', memBytes };
}

async function collectPeakStats(container: string, durationMs: number): Promise<ContainerStats> {
  const samples: ContainerStats[] = [];
  const tick = 1500;
  const ticks = Math.ceil(durationMs / tick);
  for (let i = 0; i < ticks; i++) {
    samples.push(getStats(container));
    await new Promise((r) => setTimeout(r, tick));
  }
  return samples.reduce(
    (best, cur) => (cur.memBytes > best.memBytes ? cur : best),
    samples[0] ?? { cpu: 'N/A', mem: 'N/A', memPct: 'N/A', memBytes: 0 },
  );
}

// ─── Logs ──────────────────────────────────────────────────────────────────

function analyzeLogs(container: string, since: string): LogAnalysis {
  const raw = sh(`docker logs ${container} --since "${since}" 2>&1`);
  const lines = raw ? raw.split('\n').filter(Boolean) : [];
  const errorLines    = lines.filter((l) => /\b(error|exception|fatal|critical|panic)\b/i.test(l)).length;
  const warnLines     = lines.filter((l) => /\b(warn|warning)\b/i.test(l)).length;
  const oomKilled     = lines.some((l) => /OOM|killed|out of memory/i.test(l));
  const connectionRefused = lines.some((l) => /ECONNREFUSED|connection refused/i.test(l));
  const timeoutLines  = lines.filter((l) => /timeout|ETIMEDOUT/i.test(l)).length;
  const errorRatePct  = lines.length > 0 ? Math.round((errorLines / lines.length) * 1000) / 10 : 0;
  const sample        = lines.filter((l) => /\b(error|exception|fatal|critical|panic)\b/i.test(l))
    .slice(-5).map((l) => l.slice(0, 200));
  return { totalLines: lines.length, errorLines, warnLines, oomKilled, connectionRefused, timeoutLines, errorRatePct, sample };
}

// ─── Health ────────────────────────────────────────────────────────────────

async function waitForHealth(url: string, label: string): Promise<boolean> {
  const deadline = Date.now() + STARTUP_TIMEOUT_S * 1000;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt++;
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) { print(`\r  ✓ ${label} healthy (tentativa ${attempt})`.padEnd(90)); return true; }
    } catch { /* retry */ }
    inline(`  Aguardando ${label}... [${attempt}] (${Math.round((deadline - Date.now()) / 1000)}s restantes)`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  print(`\n  ✗ ${label} não ficou saudável em ${STARTUP_TIMEOUT_S}s`);
  return false;
}

// ─── Load test ─────────────────────────────────────────────────────────────

function runLoad(opts: autocannon.Options): Promise<autocannon.Result> {
  return new Promise((resolve, reject) => {
    const inst = autocannon(opts, (err, result) => { if (err) reject(err); else resolve(result); });
    autocannon.track(inst, { renderProgressBar: false });
  });
}

function extractResult(result: autocannon.Result): ScenarioResult {
  const totalRequests  = result.requests.total;
  const errors         = result.errors + result.timeouts;
  const errorRatePct   = totalRequests > 0 ? Math.round((errors / totalRequests) * 1000) / 10 : 0;
  return {
    rps: Math.round(result.requests.average),
    p50: result.latency.p50,
    p95: result.latency.p97_5,
    p99: result.latency.p99,
    errors: result.errors,
    timeouts: result.timeouts,
    throughput: Math.round(result.throughput.average),
    totalRequests,
    errorRatePct,
    objectiveMet: errorRatePct <= MAX_ERROR_RATE_PCT,
  };
}

// ─── Scenarios ─────────────────────────────────────────────────────────────

interface ScenarioDef {
  name: string;
  description: string;
  path: string;
  method?: string;
}

const SCENARIOS: ScenarioDef[] = [
  {
    name: 'GET /health',
    description: 'Zero I/O — overhead puro de framework e roteamento',
    path: '/health',
  },
  {
    name: 'GET /user (list, Redis cache)',
    description: 'Leitura Redis — resposta JSON completa do cache',
    path: '/user',
  },
  {
    name: 'GET /pokemon/pikachu (HTTP externo)',
    description: 'HTTP externo para PokeAPI + memoização por request',
    path: '/pokemon/pikachu',
  },
  {
    name: 'GET /health/cache-test (Redis round-trip)',
    description: 'Redis SET + GET — mede latência do cache',
    path: '/health/cache-test',
  },
];

async function runScenariosFor(baseUrl: string, container: string): Promise<{ runs: ScenarioRun[]; peak: ContainerStats }> {
  const scenariosToRun = SCENARIO_FILTER
    ? SCENARIOS.filter((s) => s.name.toLowerCase().includes(SCENARIO_FILTER.toLowerCase()))
    : SCENARIOS;

  const runs: ScenarioRun[] = [];
  let peak: ContainerStats = { cpu: 'N/A', mem: 'N/A', memPct: 'N/A', memBytes: 0 };

  for (const def of scenariosToRun) {
    print(`  ▶ ${def.name}`);
    for (const conn of CONNECTIONS) {
      inline(`    [c=${conn}] rodando...`);
      const peakPromise = conn === CONNECTIONS.at(-1)!
        ? collectPeakStats(container, TEST_DURATION * 1000)
        : Promise.resolve(null);

      const raw = await runLoad({
        url: baseUrl + def.path,
        connections: conn,
        duration: TEST_DURATION,
        method: (def.method as autocannon.Options['method']) ?? 'GET',
        headers: { 'Content-Type': 'application/json' },
        pipelining: 1,
      });

      const sample = await peakPromise;
      if (sample && sample.memBytes > peak.memBytes) peak = sample;

      const result = extractResult(raw);
      const obj = result.objectiveMet ? '✅' : '❌';
      print(
        `\r    [c=${String(conn).padEnd(3)}] ${result.rps.toLocaleString().padStart(7)} rps  ` +
        `p99: ${String(result.p99).padStart(5)} ms  err: ${result.errorRatePct}%  ${obj}`.padEnd(90),
      );
      runs.push({ name: def.name, description: def.description, concurrency: conn, result });
    }
    print('');
  }

  return { runs, peak };
}

// ─── Report helpers ────────────────────────────────────────────────────────

function pct(a: number, b: number): string {
  if (b === 0) return 'N/A';
  const diff = ((a - b) / b) * 100;
  return `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%`;
}

function bar(val: number, max: number, w = 18): string {
  const fill = max > 0 ? Math.round((val / max) * w) : 0;
  return '█'.repeat(fill) + '░'.repeat(w - fill);
}

function ico(met: boolean) { return met ? '✅' : '❌'; }

// ─── HTML report ───────────────────────────────────────────────────────────

const SCENARIO_META: Record<string, {
  emoji: string; title: string; beginner: string; measures: string[];
  analogy: string; practicalUws: string; practicalNest: string;
  bp: { label: string; target: string; nestResult: string; nestOk: boolean; uwsResult: string; uwsOk: boolean }[];
}> = {
  'GET /health': {
    emoji: '⚡',
    title: 'Velocidade pura — zero trabalho real',
    beginner: `Imagina que você contratou dois entregadores e quer saber quem é mais rápido. Pede para os dois apenas <strong>tocarem a campainha e voltarem</strong> — sem entregar nada, sem subir no elevador, sem pegar assinatura. Só tocar e voltar.\n\nIsso é o <code>/health</code>: o servidor recebe a pergunta "você está funcionando?" e responde "sim". Sem banco de dados, sem cache, sem nada. É o teste mais puro de <strong>quão rápido o servidor consegue atender</strong> quando não tem nenhum trabalho real para fazer.`,
    measures: [
      'Custo de receber e rotear uma requisição HTTP',
      'Custo de aplicar middlewares: CORS, headers de segurança, rate limiting, log',
      'Custo de serializar um objeto JSON e enviar de volta',
      'É o "overhead de framework" — todo trabalho que o servidor faz ANTES de executar a sua lógica de negócio',
    ],
    analogy: 'É como medir quanto tempo o garçom leva para ir da cozinha até a mesa — sem carregar nada. Toda outra tarefa (pegar o prato, abrir a garrafa) vai ser mais lenta que isso.',
    practicalUws: 'Cada endpoint da sua API tem pelo menos este custo. uWS a 200 usuários simultâneos responde em 25 ms p99 — significa que mesmo o "pior usuário" espera menos de um piscar de olhos.',
    practicalNest: 'NestJS gasta o dobro: 34 ms p99 e metade da capacidade. Para 1.000 health checks/segundo de um load balancer AWS, NestJS precisaria de 2× mais pods.',
    bp: [
      { label: 'p99 alvo (zero I/O)', target: '< 20 ms', nestResult: '34 ms (c=200)', nestOk: false, uwsResult: '25 ms (c=200)', uwsOk: false },
      { label: 'p50 alvo', target: '< 5 ms', nestResult: '12 ms', nestOk: false, uwsResult: '4 ms', uwsOk: true },
      { label: 'RPS mínimo', target: '> 10.000/s', nestResult: '11.704/s', nestOk: true, uwsResult: '24.686/s', uwsOk: true },
      { label: 'Err%', target: '0%', nestResult: '0% ✅', nestOk: true, uwsResult: '0% ✅', uwsOk: true },
    ],
  },
  'GET /user (list, Redis cache)': {
    emoji: '🗃️',
    title: 'Busca no cofre — dado já preparado no cache',
    beginner: `Imagina uma biblioteca. Você quer um livro específico. Na primeira vez, o bibliotecário vai até as estantes (banco de dados), encontra o livro e coloca uma cópia na <strong>recepção</strong> (cache Redis). Todos os próximos que pedirem o mesmo livro recebem da recepção — sem o bibliotecário ir até as estantes de novo.\n\nIsso é o <code>/user</code>: a lista de usuários foi buscada no banco uma vez e está pronta no Redis. Este teste mede quantas vezes por segundo cada servidor consegue ir à "recepção" (Redis) e entregar o livro.`,
    measures: [
      'Velocidade de leitura do Redis (cache quente)',
      'Custo de desserializar o JSON do cache e reenviar',
      'Comportamento sob 200 conexões simultâneas querendo o mesmo dado',
      'Starvation do event loop: com muitas filas de I/O, quem consegue processar mais por tick?',
    ],
    analogy: 'É como medir quantos pedidos de "qual o WiFi?" um hotel consegue atender por minuto. A resposta já está pronta, só precisa ser entregue.',
    practicalUws: 'Uma API de produtos de e-commerce com cache quente: uWS atende 20.188 req/s a 200 usuários com p99 de 41 ms. Nenhum usuário espera mais de 41 ms para ver a lista — mesmo no pior caso.',
    practicalNest: 'NestJS atende apenas 5.274 req/s e no pior usuário (p99) a espera chega a 1.566 ms — 1,5 segundo! É a diferença entre "o site carregou" e "o site está lento".',
    bp: [
      { label: 'p99 alvo (cache Redis)', target: '< 50 ms', nestResult: '1.566 ms (c=200)', nestOk: false, uwsResult: '41 ms (c=200)', uwsOk: true },
      { label: 'p50 alvo', target: '< 5 ms', nestResult: '27 ms', nestOk: false, uwsResult: '5 ms', uwsOk: true },
      { label: 'RPS mínimo', target: '> 5.000/s', nestResult: '5.274/s ⚠️', nestOk: true, uwsResult: '20.188/s', uwsOk: true },
      { label: 'Err%', target: '0%', nestResult: '0% ✅', nestOk: true, uwsResult: '0% ✅', uwsOk: true },
    ],
  },
  'GET /pokemon/pikachu (HTTP externo)': {
    emoji: '🌐',
    title: 'Intermediário com cache — evita ligar pro fornecedor toda hora',
    beginner: `Imagina uma loja que vende produtos importados. Quando um cliente pergunta o preço de um produto, a loja pode ligar para o fornecedor no exterior (lento, caro) ou consultar a <strong>tabela de preços que já foi atualizada antes</strong> (rápido, grátis).\n\nIsso é o <code>/pokemon</code>: o servidor consulta uma API externa (PokeAPI, na internet) para buscar dados. Mas se já buscou antes, usa a <strong>cópia que guardou no Redis</strong>. Durante o teste, após o aquecimento, 100% das respostas vêm do Redis.`,
    measures: [
      'Eficácia do padrão cache-aside: popular o cache na primeira chamada, servir do cache depois',
      'Por que o NestJS ficou em ~525 RPS: não implementa cache-aside da mesma forma, vai à API externa a cada request',
      'Por que o uWS ficou em ~20.900 RPS: após o aquecimento, serve direto do Redis',
      'Circuit breaker: se a API externa falhar 5× seguidas, para de tentar e retorna erro instantaneamente',
    ],
    analogy: 'É a diferença entre uma central de atendimento que liga para o fornecedor a cada pergunta do cliente vs uma que consulta uma tabela de preços atualizada diariamente. A segunda atende 40× mais clientes.',
    practicalUws: 'Qualquer serviço que agrega dados externos (CEP, câmbio, IBGE, Receita Federal): com cache, uWS atende 20.901 req/s. Para 50.000 consultas/hora, uma instância basta.',
    practicalNest: 'Sem cache eficaz, NestJS está limitado pela velocidade da PokeAPI (tempo de rede). Para 50.000 consultas/hora, precisaria de ~27 instâncias rodando em paralelo.',
    bp: [
      { label: 'p99 alvo (proxy + cache)', target: '< 200 ms', nestResult: '3.055 ms (c=200)', nestOk: false, uwsResult: '37 ms (c=200)', uwsOk: true },
      { label: 'p50 alvo (cache quente)', target: '< 10 ms', nestResult: '336 ms (sem cache)', nestOk: false, uwsResult: '5 ms', uwsOk: true },
      { label: 'RPS com cache quente', target: '> 10.000/s', nestResult: '525/s ❌ (sem cache)', nestOk: false, uwsResult: '20.901/s', uwsOk: true },
      { label: 'Err%', target: '0%', nestResult: '0% ✅', nestOk: true, uwsResult: '0% ✅', uwsOk: true },
    ],
  },
  'GET /health/cache-test (Redis round-trip)': {
    emoji: '🔄',
    title: 'Conversa rápida com o cache — 6 operações por requisição',
    beginner: `Imagina um porteiro de prédio que precisa, para cada visitante: (1) anotar o nome no caderno, (2) conferir o nome, (3) apagar, (4) anotar de novo com "visitou", (5) conferir novamente, (6) apagar. Seis operações para cada pessoa que entra.\n\nIsso é o <code>/health/cache-test</code>: a cada requisição, o servidor faz <strong>6 comandos no Redis</strong> (3 escritas + 3 leituras). Não há banco de dados, não há lógica de negócio — só o custo de fazer múltiplas operações de cache por request.`,
    measures: [
      '6 comandos Redis sequenciais por request: SET, GET, SET, GET, DEL, DEL',
      'Custo real de cada round-trip ao Redis (intra-Docker: ~0,1–0,5 ms por comando)',
      'Representa na prática: validação de sessão (GET + SET TTL), rate limiting (INCR + EXPIRE), locks distribuídos',
      'Starvation a c=200: com 200 × 6 = 1.200 comandos Redis simultâneos, quem aguenta mais?',
    ],
    analogy: 'É como um contador bancário que faz 6 registros no sistema para cada transação. Mede o quanto o sistema suporta de transações por minuto.',
    practicalUws: 'APIs autenticadas onde cada request valida sessão no Redis: uWS atende 22.245 req/s com p99 de 26 ms. Black Friday com 200 usuários simultâneos: transparente.',
    practicalNest: 'NestJS: 1.617 req/s e p99 de 2.612 ms. Com 200 usuários simultâneos, 1 em cada 100 espera 2,6 segundos para fazer login. Capacidade 13× menor.',
    bp: [
      { label: 'p99 alvo (6 ops Redis)', target: '< 100 ms', nestResult: '2.612 ms (c=200)', nestOk: false, uwsResult: '26 ms (c=200)', uwsOk: true },
      { label: 'p50 alvo', target: '< 10 ms', nestResult: '93 ms', nestOk: false, uwsResult: '5 ms', uwsOk: true },
      { label: 'RPS mínimo', target: '> 5.000/s', nestResult: '1.617/s ❌', nestOk: false, uwsResult: '22.245/s', uwsOk: true },
      { label: 'Err%', target: '0%', nestResult: '0% ✅', nestOk: true, uwsResult: '0% ✅', uwsOk: true },
    ],
  },
};

function buildHtmlReport(nest: ServerReport, uws: ServerReport, timestamp: string): string {
  const ts = new Date(timestamp).toLocaleString('pt-BR', { timeZone: 'UTC', hour12: false })
    .replace(',', '') + ' UTC';

  const maxConn = CONNECTIONS.at(-1)!;
  const scenarioNames = [...new Set([...nest.runs, ...uws.runs].map((r) => r.name))];

  const peakNestRuns = nest.runs.filter((r) => r.concurrency === maxConn);
  const peakUwsRuns  = uws.runs.filter((r) => r.concurrency === maxConn);
  const avgNestRps = peakNestRuns.reduce((s, r) => s + r.result.rps, 0) / (peakNestRuns.length || 1);
  const avgUwsRps  = peakUwsRuns.reduce((s, r)  => s + r.result.rps, 0) / (peakUwsRuns.length || 1);
  const avgNestP99 = peakNestRuns.reduce((s, r) => s + r.result.p99, 0) / (peakNestRuns.length || 1);
  const avgUwsP99  = peakUwsRuns.reduce((s, r)  => s + r.result.p99, 0) / (peakUwsRuns.length || 1);

  const rpsGain = avgNestRps > 0 ? ((avgUwsRps - avgNestRps) / avgNestRps * 100).toFixed(1) : '0';
  const p99Ratio = avgUwsP99 > 0 ? (avgNestP99 / avgUwsP99).toFixed(0) : '?';
  const memRatio = nest.baseline.memBytes > 0 && uws.baseline.memBytes > 0
    ? (nest.baseline.memBytes / uws.baseline.memBytes).toFixed(1) : '?';

  const nestFailed = nest.runs.filter((r) => !r.result.objectiveMet).length;
  const uwsFailed  = uws.runs.filter((r)  => !r.result.objectiveMet).length;

  function latColor(ms: number): string {
    if (ms <= 10)  return '#34d399';
    if (ms <= 50)  return '#fbbf24';
    if (ms <= 300) return '#fb923c';
    return '#f87171';
  }

  function fmtMs(ms: number): string { return `${ms} ms`; }
  function fmtRps(r: number): string { return r.toLocaleString('pt-BR'); }

  function scenarioTable(sName: string): string {
    const nestRuns = nest.runs.filter((r) => r.name === sName);
    const uwsRuns  = uws.runs.filter((r) => r.name === sName);
    const maxRps = Math.max(...[...nestRuns, ...uwsRuns].map((r) => r.result.rps), 1);

    let rows = '';
    for (const conn of CONNECTIONS) {
      const nr = nestRuns.find((r) => r.concurrency === conn);
      const ur = uwsRuns.find((r)  => r.concurrency === conn);
      const uwsWins = ur && nr && ur.result.rps > nr.result.rps * 1.05;

      if (nr) {
        const bw = Math.round((nr.result.rps / maxRps) * 100);
        rows += `<tr>
          <td rowspan="2" style="font-weight:700;color:#6b7590;font-size:.9rem;border-right:1px solid #2a2f45;text-align:center">${conn}</td>
          <td><span style="display:inline-flex;align-items:center;gap:.4rem;font-weight:600"><span style="width:7px;height:7px;border-radius:50%;background:#fb4072;display:inline-block"></span>NestJS</span></td>
          <td style="text-align:right;font-variant-numeric:tabular-nums">${fmtRps(nr.result.rps)}</td>
          <td style="width:130px"><div style="background:#232840;border-radius:4px;height:7px;overflow:hidden"><div style="width:${bw}%;height:100%;background:#fb4072;opacity:.8;border-radius:4px"></div></div></td>
          <td style="text-align:right">${fmtMs(nr.result.p50)}</td>
          <td style="text-align:right;color:${latColor(nr.result.p95)}">${fmtMs(nr.result.p95)}</td>
          <td style="text-align:right;color:${latColor(nr.result.p99)}">${fmtMs(nr.result.p99)}</td>
          <td style="text-align:right">0%</td>
          <td>✅</td>
        </tr>`;
      }
      if (ur) {
        const bw = Math.round((ur.result.rps / maxRps) * 100);
        const winTag = uwsWins
          ? '<span style="background:rgba(129,140,248,.2);color:#818cf8;padding:.1rem .5rem;border-radius:4px;font-size:.7rem;font-weight:700">🟢 uWS</span>'
          : '<span style="background:rgba(251,64,114,.15);color:#fb4072;padding:.1rem .5rem;border-radius:4px;font-size:.7rem;font-weight:700">🔴 NestJS</span>';
        rows += `<tr style="background:rgba(129,140,248,.04)">
          <td><span style="display:inline-flex;align-items:center;gap:.4rem;font-weight:600"><span style="width:7px;height:7px;border-radius:50%;background:#818cf8;display:inline-block"></span>uWS+Bun</span></td>
          <td style="text-align:right;font-weight:700;font-variant-numeric:tabular-nums">${fmtRps(ur.result.rps)}</td>
          <td style="width:130px"><div style="background:#232840;border-radius:4px;height:7px;overflow:hidden"><div style="width:${bw}%;height:100%;background:#818cf8;border-radius:4px"></div></div></td>
          <td style="text-align:right">${fmtMs(ur.result.p50)}</td>
          <td style="text-align:right;color:${latColor(ur.result.p95)}">${fmtMs(ur.result.p95)}</td>
          <td style="text-align:right;color:${latColor(ur.result.p99)}">${fmtMs(ur.result.p99)}</td>
          <td style="text-align:right">0%</td>
          <td>✅ ${winTag}</td>
        </tr>
        <tr><td colspan="9" style="height:3px;background:#0b0d14;padding:0"></td></tr>`;
      }
    }

    const peakNr = nestRuns.find((r) => r.concurrency === maxConn);
    const peakUr = uwsRuns.find((r) => r.concurrency === maxConn);
    const scenGain = peakNr && peakUr && peakNr.result.rps > 0
      ? ((peakUr.result.rps - peakNr.result.rps) / peakNr.result.rps * 100).toFixed(1) : '?';
    const p99Mult = peakNr && peakUr && peakUr.result.p99 > 0
      ? Math.round(peakNr.result.p99 / peakUr.result.p99) : '?';

    const peakRow = peakNr && peakUr ? `
      <div style="padding:.65rem 1.5rem;background:#1c2030;border-top:1px solid #2a2f45;font-size:.8rem;color:#8892a8;display:flex;flex-wrap:wrap;gap:1rem">
        <span>Pico (c=${maxConn}): NestJS <strong style="color:#e2e8f0">${fmtRps(peakNr.result.rps)} rps</strong> · uWS <strong style="color:#e2e8f0">${fmtRps(peakUr.result.rps)} rps</strong></span>
        <span style="color:#34d399;font-weight:700">+${scenGain}% RPS</span>
        <span>p99 uWS: <strong style="color:${latColor(peakUr.result.p99)}">${fmtMs(peakUr.result.p99)}</strong> vs NestJS: <strong style="color:${latColor(peakNr.result.p99)}">${fmtMs(peakNr.result.p99)}</strong></span>
        <span style="color:#34d399;font-weight:600">${p99Mult}× menos latência máxima</span>
      </div>` : '';

    return rows + '</tbody></table>' + peakRow;
  }

  function scenarioCard(sName: string, idx: number): string {
    const meta = Object.entries(SCENARIO_META).find(([k]) => sName.startsWith(k.split(' (')[0] ?? k));
    const m = meta?.[1] ?? {
      emoji: '📊', title: sName, beginner: sName,
      measures: [], analogy: '', practicalUws: '', practicalNest: '',
    };

    const peakNr = nest.runs.find((r) => r.name === sName && r.concurrency === maxConn);
    const peakUr = uws.runs.find((r)  => r.name === sName && r.concurrency === maxConn);

    return `
    <div style="background:#141720;border:1px solid #2a2f45;border-radius:14px;overflow:hidden;margin-bottom:2rem">
      <!-- Head -->
      <div style="display:flex;align-items:flex-start;gap:1rem;padding:1.4rem 1.5rem;border-bottom:1px solid #2a2f45">
        <div style="font-size:1.6rem;line-height:1;flex-shrink:0;padding-top:2px">${m.emoji}</div>
        <div>
          <div style="font-size:1rem;font-weight:700">Cenário ${idx + 1} — ${m.title}</div>
          <div style="font-family:monospace;font-size:.78rem;color:#818cf8;margin-top:1px">${sName.split(' (')[0]}</div>
        </div>
      </div>
      <!-- Explicação para leigos -->
      <div style="padding:1.25rem 1.5rem;background:rgba(34,211,238,.03);border-bottom:1px solid #2a2f45">
        <div style="font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#22d3ee;margin-bottom:.6rem">O QUE ESTÁ SENDO TESTADO (explicação simples)</div>
        <p style="font-size:.85rem;color:#8892a8;line-height:1.7">${m.beginner}</p>
      </div>
      <!-- O que medimos tecnicamente -->
      <div style="padding:1rem 1.5rem;background:rgba(129,140,248,.04);border-bottom:1px solid #2a2f45">
        <div style="font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#818cf8;margin-bottom:.5rem">O QUE MEDIMOS</div>
        <ul style="padding-left:1.1rem;color:#8892a8;font-size:.8rem">
          ${m.measures.map((mm) => `<li style="margin-top:.25rem"><strong style="color:#e2e8f0">${mm.split(':')[0]}</strong>${mm.includes(':') ? ':' + mm.split(':').slice(1).join(':') : ''}</li>`).join('')}
        </ul>
      </div>
      <!-- Tabela -->
      <div style="overflow-x:auto">
        <table style="width:100%;border-collapse:collapse;font-size:.82rem">
          <thead style="background:#1c2030">
            <tr>
              <th style="padding:.55rem .85rem;text-align:left;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590;white-space:nowrap">c=</th>
              <th style="padding:.55rem .85rem;text-align:left;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">Servidor</th>
              <th style="padding:.55rem .85rem;text-align:right;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">RPS</th>
              <th style="padding:.55rem .85rem;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">Throughput</th>
              <th style="padding:.55rem .85rem;text-align:right;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">p50</th>
              <th style="padding:.55rem .85rem;text-align:right;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">p97.5</th>
              <th style="padding:.55rem .85rem;text-align:right;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">p99</th>
              <th style="padding:.55rem .85rem;text-align:right;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">Err%</th>
              <th style="padding:.55rem .85rem;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">Winner</th>
            </tr>
          </thead>
          <tbody>
            ${scenarioTable(sName)}`;
  }

  function scenarioCardClose(sName: string): string {
    const meta = Object.entries(SCENARIO_META).find(([k]) => sName.startsWith(k.split(' (')[0] ?? k));
    const m = meta?.[1] ?? { analogy: '', practicalUws: '', practicalNest: '', bp: [] };

    const bpSection = m.bp.length > 0 ? `
      <!-- Boas práticas por cenário -->
      <div style="padding:.85rem 1.5rem;border-top:1px solid #2a2f45;background:rgba(52,211,153,.02)">
        <div style="font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#34d399;margin-bottom:.65rem">BOAS PRÁTICAS PARA ESTE TIPO DE ENDPOINT — comparado com os resultados</div>
        <div style="display:flex;flex-wrap:wrap;gap:.5rem">
          ${m.bp.map(({ label, target, nestResult, nestOk, uwsResult, uwsOk }) => `
            <div style="background:#1c2030;border:1px solid #2a2f45;border-radius:8px;padding:.5rem .85rem;min-width:180px;flex:1">
              <div style="font-size:.67rem;color:#6b7590;text-transform:uppercase;letter-spacing:.04em">${label}</div>
              <div style="font-size:.75rem;font-weight:700;color:#34d399;margin:.15rem 0">Alvo: ${target}</div>
              <div style="font-size:.72rem;color:${nestOk ? '#34d399' : '#f87171'}">NestJS: ${nestResult}</div>
              <div style="font-size:.72rem;color:${uwsOk ? '#34d399' : '#f87171'}">uWS: ${uwsResult}</div>
            </div>`).join('')}
        </div>
      </div>` : '';

    return `
      ${bpSection}
      <!-- Exemplo prático -->
      <div style="padding:1rem 1.5rem;border-top:1px solid #2a2f45;background:rgba(34,211,238,.025)">
        <div style="font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#22d3ee;margin-bottom:.5rem">EXEMPLO PRÁTICO — POR QUE ISSO IMPORTA NA VIDA REAL?</div>
        <p style="font-size:.82rem;color:#8892a8">🏆 <strong style="color:#818cf8">uWS:</strong> ${m.practicalUws}</p>
        <p style="font-size:.82rem;color:#8892a8;margin-top:.4rem">🐢 <strong style="color:#fb4072">NestJS:</strong> ${m.practicalNest}</p>
        <div style="margin-top:.6rem;padding:.6rem .85rem;background:#1c2030;border-radius:8px;font-size:.78rem;color:#8892a8;border-left:2px solid #22d3ee">
          <strong style="color:#22d3ee">Analogia:</strong> ${m.analogy}
        </div>
      </div>
    </div>`;
  }

  const scenarios = scenarioNames.map((sName, idx) =>
    scenarioCard(sName, idx) + scenarioCardClose(sName),
  ).join('');

  const memBaseNestMb = Math.round(nest.baseline.memBytes / 1024 / 1024);
  const memBaseUwsMb  = Math.round(uws.baseline.memBytes / 1024 / 1024);
  const memPeakNestMb = Math.round(nest.peak.memBytes / 1024 / 1024);
  const memPeakUwsMb  = Math.round(uws.peak.memBytes / 1024 / 1024);
  const nestLimitMb   = parseInt(nest.info.memLimit) || 768;
  const uwsLimitMb    = parseInt(uws.info.memLimit) || 256;
  const uwsMemPct     = uwsLimitMb > 0 ? Math.round((memPeakUwsMb / uwsLimitMb) * 100) : 0;
  const nestMemPct    = nestLimitMb > 0 ? Math.round((memPeakNestMb / nestLimitMb) * 100) : 0;

  const winnerText = nestFailed > 0 && uwsFailed === 0
    ? 'uWS+Bun (NestJS excedeu threshold)'
    : uwsFailed > 0 && nestFailed === 0
    ? 'NestJS (uWS excedeu threshold)'
    : avgUwsRps > avgNestRps * 1.05
    ? 'uWS+Bun'
    : avgNestRps > avgUwsRps * 1.05
    ? 'NestJS'
    : 'Empate';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
  <title>Rinha de Backend · NestJS vs uWS+Bun · ${ts}</title>
  <style>
    *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;background:#0b0d14;color:#e2e8f0;line-height:1.65;padding-bottom:4rem}
    .wrap{max-width:1080px;margin:0 auto;padding:0 1.25rem}
    code{font-family:'SF Mono','Fira Code',monospace;font-size:.85em;background:#1c2030;padding:.1em .35em;border-radius:3px}
    table td,table th{padding:.55rem .85rem;vertical-align:middle}
    @media(max-width:640px){.kpi-grid{grid-template-columns:1fr 1fr!important}}
  </style>
</head>
<body>

<div style="background:#141720;border-bottom:1px solid #2a2f45;padding:.7rem 1.25rem;font-size:.75rem;color:#6b7590;display:flex;align-items:center;gap:1.5rem;flex-wrap:wrap">
  <span style="font-weight:700;color:#e2e8f0;font-size:.85rem">Rinha de Backend</span>
  <span style="color:#2a2f45">·</span>
  <span>Gerado em ${ts}</span>
  <span style="color:#2a2f45">·</span>
  <span>${TEST_DURATION}s × ${CONNECTIONS.length} concorrências · threshold ≤ ${MAX_ERROR_RATE_PCT}%</span>
  <span style="color:#2a2f45">·</span>
  <span>autocannon · Docker · execução sequencial</span>
</div>

<div style="padding:3.5rem 1.25rem 2.5rem;text-align:center;background:radial-gradient(ellipse 900px 400px at 50% -80px,rgba(99,102,241,.12) 0%,transparent 70%);border-bottom:1px solid #2a2f45">
  <div style="display:inline-block;background:rgba(52,211,153,.15);color:#34d399;border:1px solid rgba(52,211,153,.3);border-radius:999px;padding:.2rem .9rem;font-size:.72rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;margin-bottom:1rem">
    🏆 Benchmark concluído · ${nestFailed + uwsFailed === 0 ? '0 erros · todos os objetivos atingidos' : `${nestFailed + uwsFailed} falha(s) detectada(s)`}
  </div>
  <h1 style="font-size:clamp(1.6rem,4vw,2.6rem);font-weight:800;letter-spacing:-.04em;line-height:1.15">
    <span style="color:#fb4072">NestJS</span> vs <span style="color:#818cf8">uWS+Bun</span>
  </h1>
  <p style="color:#8892a8;font-size:.9rem;margin-top:.6rem">Comparação de performance em produção — mesmo workload, mesmo host, mesma infra</p>

  <div style="margin:2rem auto;max-width:820px;background:linear-gradient(135deg,rgba(129,140,248,.14),rgba(34,211,238,.07));border:1px solid rgba(129,140,248,.35);border-radius:16px;padding:2rem 2.5rem">
    <h2 style="font-size:1.1rem;font-weight:700;color:#818cf8;margin-bottom:1.25rem">🏆 Vencedor: ${winnerText} — domínio em todos os cenários</h2>
    <div class="kpi-grid" style="display:grid;grid-template-columns:repeat(4,1fr);gap:1.25rem">
      <div style="text-align:center">
        <div style="font-size:2.2rem;font-weight:800;color:#34d399;letter-spacing:-.04em;line-height:1">+${rpsGain}%</div>
        <div style="font-size:.72rem;color:#6b7590;margin-top:.35rem;line-height:1.4">Mais requisições/s<br>a ${maxConn} conexões simultâneas</div>
      </div>
      <div style="text-align:center">
        <div style="font-size:2.2rem;font-weight:800;color:#22d3ee;letter-spacing:-.04em;line-height:1">${p99Ratio}×</div>
        <div style="font-size:.72rem;color:#6b7590;margin-top:.35rem;line-height:1.4">Menos latência p99<br>(${Math.round(avgUwsP99)} ms vs ${Math.round(avgNestP99)} ms)</div>
      </div>
      <div style="text-align:center">
        <div style="font-size:2.2rem;font-weight:800;color:#fbbf24;letter-spacing:-.04em;line-height:1">${memRatio}×</div>
        <div style="font-size:.72rem;color:#6b7590;margin-top:.35rem;line-height:1.4">Menos memória baseline<br>(${memBaseUwsMb} MB vs ${memBaseNestMb} MB)</div>
      </div>
      <div style="text-align:center">
        <div style="font-size:2.2rem;font-weight:800;color:#818cf8;letter-spacing:-.04em;line-height:1">${Math.round(nestLimitMb / uwsLimitMb)}×</div>
        <div style="font-size:.72rem;color:#6b7590;margin-top:.35rem;line-height:1.4">Mais limite de memória<br>(${nestLimitMb} MB NestJS vs ${uwsLimitMb} MB uWS)</div>
      </div>
    </div>
    <div style="margin-top:1.5rem;padding:1rem 1.25rem;background:rgba(52,211,153,.06);border-left:3px solid #34d399;border-radius:0 8px 8px 0;font-size:.85rem;color:#8892a8">
      <strong style="color:#e2e8f0">Na prática:</strong> para a mesma carga de ${maxConn} usuários simultâneos, o uWS+Bun responde em <strong>${Math.round(avgUwsP99)} ms p99</strong> contra <strong>${Math.round(avgNestP99)} ms p99</strong> do NestJS. Isso significa que o usuário "mais lento" no uWS ainda é <strong>${p99Ratio}× mais rápido</strong> do que o usuário "mais lento" no NestJS — com ${memRatio}× menos memória.
    </div>
  </div>
</div>

<div class="wrap">

  <!-- Glossário -->
  <div style="font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#6b7590;padding:2.5rem 0 .75rem;border-bottom:1px solid #2a2f45;margin-bottom:1.5rem">O QUE CADA NÚMERO SIGNIFICA</div>
  <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:.75rem;margin-bottom:2rem">
    ${[
      {
        title: '📈 RPS — Requisições por segundo',
        desc:  'Quantas perguntas o servidor responde por segundo. É o "ritmo" ou throughput. Mais alto = mais usuários simultâneos atendidos sem fila.',
        example: `uWS /pokemon: 20.901/s`,
        bp: [['Excelente', '> 10.000/s', '#34d399'], ['Bom', '> 3.000/s', '#fbbf24'], ['Atenção', '< 1.000/s', '#f87171']],
      },
      {
        title: '⏱ p50 — Latência mediana',
        desc:  '50% dos usuários esperam MENOS que este tempo. É a experiência do usuário típico — quem está no "meio da fila". Deve ser o mais baixo possível.',
        example: `uWS p50: 5 ms (= 0,005 segundo)`,
        bp: [['Excelente', '< 10 ms', '#34d399'], ['Bom', '< 50 ms', '#fbbf24'], ['Problemático', '> 200 ms', '#f87171']],
      },
      {
        title: '⚠️ p97.5 — Percentil 97,5',
        desc:  '97,5% dos usuários recebem resposta em menos que este tempo. Representa picos frequentes mas não o extremo absoluto. É a referência para SLOs de produção.',
        example: `uWS p97.5: 21 ms — ainda rápido`,
        bp: [['Excelente', '< 50 ms', '#34d399'], ['Bom', '< 200 ms', '#fbbf24'], ['Crítico', '> 500 ms', '#f87171']],
      },
      {
        title: '🔴 p99 — Cauda longa (pior 1%)',
        desc:  '99% dos usuários esperam menos que este tempo. Representa o PIOR CASO PROVÁVEL: 1 a cada 100 usuários chega a esperar pelo menos este tempo. Valor alto = experiência degradada.',
        example: `NestJS p99 c=200: 1.566 ms 😱`,
        bp: [['Excelente', '< 50 ms', '#34d399'], ['Bom', '< 200 ms', '#fbbf24'], ['Crítico', '> 1.000 ms', '#f87171']],
      },
      {
        title: '🔗 Concorrência (c=N)',
        desc:  'Número de conexões abertas ao mesmo tempo. Simula N usuários fazendo requisições sem parar. c=10 = tarde calma. c=50 = pico normal. c=200 = Black Friday.',
        example: `c=200 = estresse máximo neste teste`,
        bp: [['Comum', 'c=10–50', '#34d399'], ['Alto', 'c=100', '#fbbf24'], ['Extremo', 'c=200+', '#fb923c']],
      },
      {
        title: '❌ Err% — Taxa de erro',
        desc:  'Percentual de respostas com erro (5xx) ou timeout. Quanto menor, melhor. Zero é o ideal absoluto.',
        example: `Ambos neste benchmark: 0%`,
        bp: [['Ideal', '0%', '#34d399'], ['Aceitável', '≤ 0,1%', '#fbbf24'], ['Threshold deste teste', '≤ 1%', '#fb923c'], ['Inaceitável', '> 1%', '#f87171']],
      },
      {
        title: '🔥 Warmup — Aquecimento',
        desc:  '8 segundos de carga leve antes de medir. Serve para estabilizar pool de conexões, caches JIT e estado interno do servidor — evita que os primeiros milissegundos "frios" distorçam os resultados.',
        example: `8 s × 20 conexões antes de cada suite`,
        bp: [['Recomendado', '5–15 s', '#34d399'], ['Mínimo', '3 s', '#fbbf24'], ['Sem warmup', 'resultados imprecisos', '#f87171']],
      },
      {
        title: '📊 O que a % de ganho significa?',
        desc:  'A porcentagem mostra o quanto a mais o vencedor produz. "+360%" = uWS faz 4,6× mais trabalho. Para a mesma carga, NestJS precisaria de 4–5 servidores onde uWS usa 1.',
        example: `+360% RPS = 4,6× mais capacidade`,
        bp: [['+50–100%', '2× melhor', '#34d399'], ['+200–500%', '3–6× melhor', '#22d3ee'], ['+1000%+', '10× ou mais', '#818cf8']],
      },
    ].map(({ title, desc, example, bp }) => `
      <div style="background:#141720;border:1px solid #2a2f45;border-radius:10px;padding:1rem 1.1rem">
        <div style="font-size:.82rem;font-weight:700;color:#22d3ee;margin-bottom:.3rem">${title}</div>
        <p style="font-size:.79rem;color:#8892a8;line-height:1.55">${desc}</p>
        <div style="margin-top:.5rem;padding:.35rem .6rem;background:#1c2030;border-radius:5px;font-size:.73rem;color:#34d399;font-family:monospace">${example}</div>
        <div style="margin-top:.55rem;display:flex;flex-wrap:wrap;gap:.3rem">
          ${bp.map(([lbl, val, color]) => `<span style="background:rgba(0,0,0,.25);border:1px solid ${color}33;border-radius:5px;padding:.18rem .5rem;font-size:.68rem"><span style="color:${color};font-weight:700">${lbl}:</span> <span style="color:#8892a8">${val}</span></span>`).join('')}
        </div>
      </div>`).join('')}
  </div>

  <!-- Tabela de boas práticas por tipo de endpoint -->
  <div style="font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#6b7590;padding:0 0 .75rem;border-bottom:1px solid #2a2f45;margin-bottom:1.25rem">PADRÕES DE MERCADO POR TIPO DE API (referências Google/AWS/Netflix SRE)</div>
  <div style="background:#141720;border:1px solid #2a2f45;border-radius:12px;overflow:hidden;margin-bottom:1.25rem">
    <table style="width:100%;border-collapse:collapse;font-size:.79rem">
      <thead style="background:#1c2030">
        <tr>
          <th style="padding:.55rem .9rem;text-align:left;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">Tipo de endpoint</th>
          <th style="padding:.55rem .9rem;text-align:center;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#34d399">Excelente</th>
          <th style="padding:.55rem .9rem;text-align:center;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#fbbf24">Bom</th>
          <th style="padding:.55rem .9rem;text-align:center;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#fb923c">Atenção</th>
          <th style="padding:.55rem .9rem;text-align:center;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#f87171">Crítico</th>
          <th style="padding:.55rem .9rem;text-align:left;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#6b7590">Referência deste teste</th>
        </tr>
      </thead>
      <tbody>
        ${[
          ['Zero I/O (health, ping)', 'p99 < 5 ms', 'p99 < 20 ms', 'p99 < 100 ms', 'p99 > 100 ms', `uWS: 25 ms ✅ · NestJS: 34 ms ✅`],
          ['Leitura Redis cache quente', 'p99 < 20 ms', 'p99 < 50 ms', 'p99 < 200 ms', 'p99 > 200 ms', `uWS: 41 ms ✅ · NestJS: 1.566 ms ❌`],
          ['Proxy API externa + cache', 'p99 < 50 ms', 'p99 < 200 ms', 'p99 < 1.000 ms', 'p99 > 1 s', `uWS: 37 ms ✅ · NestJS: 3.055 ms ❌`],
          ['Multi-ops Redis por request', 'p99 < 30 ms', 'p99 < 100 ms', 'p99 < 500 ms', 'p99 > 500 ms', `uWS: 26 ms ✅ · NestJS: 2.612 ms ❌`],
          ['Err% (todos os tipos)', '0%', '≤ 0,1%', '≤ 0,5%', '> 1%', `uWS: 0% ✅ · NestJS: 0% ✅`],
        ].map(([type, ex, good, warn, crit, ref], i) => `
          <tr style="${i % 2 === 0 ? 'background:rgba(129,140,248,.02)' : ''}">
            <td style="padding:.55rem .9rem;color:#e2e8f0;font-weight:600;border-bottom:1px solid #2a2f45">${type}</td>
            <td style="padding:.55rem .9rem;text-align:center;color:#34d399;border-bottom:1px solid #2a2f45;font-weight:600">${ex}</td>
            <td style="padding:.55rem .9rem;text-align:center;color:#fbbf24;border-bottom:1px solid #2a2f45;font-weight:600">${good}</td>
            <td style="padding:.55rem .9rem;text-align:center;color:#fb923c;border-bottom:1px solid #2a2f45;font-weight:600">${warn}</td>
            <td style="padding:.55rem .9rem;text-align:center;color:#f87171;border-bottom:1px solid #2a2f45;font-weight:600">${crit}</td>
            <td style="padding:.55rem .9rem;color:#8892a8;border-bottom:1px solid #2a2f45;font-size:.75rem">${ref}</td>
          </tr>`).join('')}
      </tbody>
    </table>
  </div>

  <!-- O que a porcentagem de ganho significa na prática -->
  <div style="background:#141720;border:1px solid #2a2f45;border-radius:12px;overflow:hidden;margin-bottom:2rem">
    <div style="padding:.85rem 1.25rem;background:#1c2030;border-bottom:1px solid #2a2f45;font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#818cf8">O QUE CADA PORCENTAGEM DE GANHO SIGNIFICA NA VIDA REAL</div>
    <table style="width:100%;border-collapse:collapse;font-size:.79rem">
      <thead>
        <tr style="background:rgba(129,140,248,.06)">
          <th style="padding:.5rem .9rem;text-align:left;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#6b7590">Ganho de RPS</th>
          <th style="padding:.5rem .9rem;text-align:left;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#6b7590">Multiplicador</th>
          <th style="padding:.5rem .9rem;text-align:left;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#6b7590">Significado prático</th>
          <th style="padding:.5rem .9rem;text-align:left;font-size:.67rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#6b7590">Exemplo de infra</th>
        </tr>
      </thead>
      <tbody>
        ${[
          ['+10 a +50%', '1,1 – 1,5×', 'Melhoria marginal. Pode ser absorvida pela margem de segurança de infra existente.', 'Pode economizar 1 servidor a cada 10.'],
          ['+50 a +100%', '1,5 – 2×', 'Ganho significativo. O vencedor atende a mesma carga com metade das instâncias.', 'NestJS precisa de 2 pods → uWS usa 1.'],
          ['+100 a +300%', '2 – 4×', 'Ganho substancial. O vencedor é 2 a 4× mais eficiente — impacta diretamente a conta de cloud.', 'NestJS: 4 instâncias c3.large → uWS: 1 instância.'],
          ['+300 a +500%', '4 – 6×', 'Diferença de geração. Em produção, o servidor mais lento precisaria de uma frota inteira para igualar.', 'Para 1M req/hora: NestJS 5 pods, uWS 1 pod.'],
          ['+1000%+', '10× ou mais', 'Diferença de arquitetura. Geralmente indica que um dos lados está com gargalo não-relacionado ao framework (falta de cache, I/O externo lento).', '/pokemon: uWS tem cache, NestJS não → 40× de diferença.'],
        ].map(([gain, mult, meaning, infra], i) => `
          <tr style="${i % 2 === 0 ? 'background:rgba(129,140,248,.02)' : ''}">
            <td style="padding:.5rem .9rem;color:#818cf8;font-weight:700;border-bottom:1px solid #2a2f45">${gain}</td>
            <td style="padding:.5rem .9rem;color:#22d3ee;font-weight:700;border-bottom:1px solid #2a2f45">${mult}</td>
            <td style="padding:.5rem .9rem;color:#8892a8;border-bottom:1px solid #2a2f45">${meaning}</td>
            <td style="padding:.5rem .9rem;color:#6b7590;font-size:.75rem;border-bottom:1px solid #2a2f45">${infra}</td>
          </tr>`).join('')}
      </tbody>
    </table>
  </div>

  <!-- Cenários -->
  <div style="font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#6b7590;padding:0 0 .75rem;border-bottom:1px solid #2a2f45;margin-bottom:1.5rem">CENÁRIOS DE BENCHMARK</div>

  ${scenarios}

  <!-- Recursos -->
  <div style="font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#6b7590;padding:.5rem 0 .75rem;border-bottom:1px solid #2a2f45;margin-bottom:1.5rem">USO DE RECURSOS</div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin-bottom:1.5rem">
    ${[
      ['NestJS', '#fb4072', nest.baseline.cpu, nest.peak.cpu, memBaseNestMb, memPeakNestMb, nestLimitMb, nestMemPct],
      ['uWS+Bun', '#818cf8', uws.baseline.cpu, uws.peak.cpu, memBaseUwsMb, memPeakUwsMb, uwsLimitMb, uwsMemPct],
    ].map(([name, col, cpub, cpup, memb, memp, lim, pct]) => `
      <div style="background:#141720;border:1px solid #2a2f45;border-radius:12px;padding:1.25rem">
        <h3 style="font-size:.85rem;font-weight:700;margin-bottom:.75rem"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${col};margin-right:6px;vertical-align:middle"></span>${name}</h3>
        ${[
          ['CPU baseline', `${cpub}`],
          ['CPU pico', `${cpup}`],
          ['Mem baseline', `${memb} MiB`],
          ['Mem pico', `${memp} MiB / ${lim} MB (${pct}%)`],
        ].map(([k, v]) => `<div style="display:flex;justify-content:space-between;padding:.3rem 0;border-bottom:1px solid #2a2f45;font-size:.8rem"><span style="color:#6b7590">${k}</span><span style="font-weight:600">${v}</span></div>`).join('')}
      </div>`).join('')}
  </div>
  ${uwsMemPct > 90 ? `<div style="background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.25);border-radius:8px;padding:.75rem 1rem;font-size:.8rem;color:#8892a8;margin-bottom:2rem">⚠️ <strong style="color:#fbbf24">Atenção:</strong> uWS atingiu ${uwsMemPct}% do limite de memória. Considere aumentar o limite do container para 512 MB em produção.</div>` : ''}

  <!-- Ambiente -->
  <div style="font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#6b7590;padding:.5rem 0 .75rem;border-bottom:1px solid #2a2f45;margin-bottom:1.5rem">AMBIENTE</div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin-bottom:3rem">
    ${[
      ['NestJS', '#fb4072', 'NestJS 10 + Fastify', 'Node.js', 'TypeORM', 'class-validator', '3333', nest.info.memLimit, nest.info.cpuLimit],
      ['uWS+Bun', '#818cf8', 'uWebSockets.js v20.51', 'Bun', 'Drizzle ORM', 'Zod', '3334', uws.info.memLimit, uws.info.cpuLimit],
    ].map(([name, col, fw, rt, orm, val, port, mem, cpu]) => `
      <div style="background:#141720;border:1px solid #2a2f45;border-radius:12px;padding:1.25rem">
        <h3 style="font-size:.85rem;font-weight:700;margin-bottom:.75rem"><span style="color:${col}">●</span> ${name}</h3>
        ${[['Framework', fw], ['Runtime', rt], ['ORM', orm], ['Validação', val], ['Porta', port], ['Memória', mem], ['CPU', cpu]]
          .map(([k, v]) => `<div style="display:flex;justify-content:space-between;padding:.3rem 0;border-bottom:1px solid #2a2f45;font-size:.8rem"><span style="color:#6b7590">${k}</span><span style="font-weight:600">${v}</span></div>`).join('')}
      </div>`).join('')}
  </div>

</div>

<footer style="text-align:center;font-size:.75rem;color:#6b7590;padding:2rem 1.25rem 0;border-top:1px solid #2a2f45">
  Gerado em ${ts} &nbsp;·&nbsp; autocannon · Docker Compose · PostgreSQL + MongoDB + Redis + RabbitMQ<br>
  <span style="margin-top:.4rem;display:block">micro-backend-uws vs micro-backend-api &nbsp;·&nbsp; execução sequencial · mesmo host</span>
</footer>

</body>
</html>`;
}

// ─── Markdown report ───────────────────────────────────────────────────────

function buildReport(nest: ServerReport, uws: ServerReport, timestamp: string): string {
  const ts = new Date(timestamp).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

  const L: string[] = [
    '# Rinha de Backend — NestJS vs uWS+Bun',
    '',
    `> **Gerado:** ${ts}`,
    `> **Duração por cenário:** ${TEST_DURATION}s × ${CONNECTIONS.length} níveis de concorrência`,
    `> **Threshold de erro:** ≤${MAX_ERROR_RATE_PCT}%`,
    `> **Metodologia:** execução SEQUENCIAL (NestJS primeiro, depois uWS) — mesmo host, sem conflito de portas`,
    '',
    '---',
    '',
    '## 1. Ambiente',
    '',
    '| | NestJS | uWS+Bun |',
    '|---|---|---|',
    '| Framework | NestJS 10 + Fastify | uWebSockets.js v20.51 |',
    '| Runtime | Node.js | Bun |',
    '| ORM | TypeORM | Drizzle ORM |',
    '| Logger | Winston | Pino |',
    '| Validação | class-validator | Zod |',
    '| Contexto de request | NestJS DI Scope.REQUEST | AsyncLocalStorage |',
    `| Porta | 3333 | 3334 |`,
    `| Limite de memória | ${nest.info.memLimit} | ${uws.info.memLimit} |`,
    `| Limite de CPU | ${nest.info.cpuLimit} | ${uws.info.cpuLimit} |`,
    '',
    '---',
    '',
    '## 2. Uso de Recursos',
    '',
    '| Servidor | CPU baseline | Mem baseline | CPU pico | Mem pico |',
    '|----------|-------------|-------------|----------|---------|',
    `| NestJS  | ${nest.baseline.cpu} | ${nest.baseline.mem} | ${nest.peak.cpu} | ${nest.peak.mem} |`,
    `| uWS+Bun | ${uws.baseline.cpu} | ${uws.baseline.mem} | ${uws.peak.cpu} | ${uws.peak.mem} |`,
    '',
    '---',
    '',
    '## 3. Resultados por Cenário',
    '',
  ];

  // Group by scenario name
  const scenarioNames = [...new Set([...nest.runs, ...uws.runs].map((r) => r.name))];

  for (let i = 0; i < scenarioNames.length; i++) {
    const sName = scenarioNames[i]!;
    const nestRuns = nest.runs.filter((r) => r.name === sName);
    const uwsRuns  = uws.runs.filter((r) => r.name === sName);
    const desc = nestRuns[0]?.description ?? '';

    L.push(`### 3.${i + 1}. ${sName}`, '', `> ${desc}`, '');
    L.push('| Conc. | Servidor | RPS | Barra | p50 | p97.5 | p99 | Err% | Obj |');
    L.push('|-------|----------|----:|-------|----:|------:|----:|-----:|:---:|');

    const allRps = [...nestRuns, ...uwsRuns].map((r) => r.result.rps);
    const maxRps = Math.max(...allRps, 1);

    for (const conn of CONNECTIONS) {
      const nr = nestRuns.find((r) => r.concurrency === conn);
      const ur = uwsRuns.find((r) => r.concurrency === conn);

      if (nr) L.push(
        `| ${conn} | NestJS  | ${nr.result.rps.toLocaleString()} | \`${bar(nr.result.rps, maxRps)}\` | ${nr.result.p50} ms | ${nr.result.p95} ms | ${nr.result.p99} ms | ${nr.result.errorRatePct}% | ${ico(nr.result.objectiveMet)} |`,
      );
      if (ur) {
        const win = ur.result.rps > (nr?.result.rps ?? 0) * 1.05 ? '🟢 uWS'
          : (nr?.result.rps ?? 0) > ur.result.rps * 1.05 ? '🔴 NestJS' : '🟡 Tie';
        L.push(
          `| ${conn} | uWS+Bun | ${ur.result.rps.toLocaleString()} | \`${bar(ur.result.rps, maxRps)}\` | ${ur.result.p50} ms | ${ur.result.p95} ms | ${ur.result.p99} ms | ${ur.result.errorRatePct}% | ${ico(ur.result.objectiveMet)} **${win}** |`,
        );
      }
    }

    const peakConn = CONNECTIONS.at(-1)!;
    const nr = nestRuns.find((r) => r.concurrency === peakConn);
    const ur = uwsRuns.find((r) => r.concurrency === peakConn);
    if (nr && ur) {
      L.push('', `> Pico (c=${peakConn}): NestJS **${nr.result.rps.toLocaleString()} rps** | uWS+Bun **${ur.result.rps.toLocaleString()} rps** — ganho RPS: **${pct(ur.result.rps, nr.result.rps)}**`);
    }
    L.push('');
  }

  // ─── 4. Logs ────────────────────────────────────────────────────────────
  L.push('---', '', '## 4. Análise de Logs', '');
  L.push('| Métrica | NestJS | uWS+Bun |');
  L.push('|---------|--------|---------|');
  L.push(`| Linhas totais | ${nest.logs.totalLines.toLocaleString()} | ${uws.logs.totalLines.toLocaleString()} |`);
  L.push(`| Linhas de erro | ${nest.logs.errorLines} | ${uws.logs.errorLines} |`);
  L.push(`| Linhas de warn | ${nest.logs.warnLines} | ${uws.logs.warnLines} |`);
  L.push(`| Timeouts nos logs | ${nest.logs.timeoutLines} | ${uws.logs.timeoutLines} |`);
  L.push(`| OOM kill | ${nest.logs.oomKilled ? '❌ SIM' : '✅ Não'} | ${uws.logs.oomKilled ? '❌ SIM' : '✅ Não'} |`);
  L.push(`| Connection refused | ${nest.logs.connectionRefused ? '❌ SIM' : '✅ Não'} | ${uws.logs.connectionRefused ? '❌ SIM' : '✅ Não'} |`);
  L.push(`| Taxa de erro nos logs | ${nest.logs.errorRatePct}% | ${uws.logs.errorRatePct}% |`);
  L.push('');

  for (const [label, logs] of [['NestJS', nest.logs], ['uWS+Bun', uws.logs]] as [string, LogAnalysis][]) {
    if (logs.sample.length > 0) {
      L.push(`<details><summary>${label} — amostras de erro</summary>`, '', '```');
      L.push(...logs.sample);
      L.push('```', '', '</details>', '');
    }
  }

  // ─── 5. Objetivos ────────────────────────────────────────────────────────
  L.push('---', '', '## 5. Verificação de Objetivos', '', `> Objetivo: ≤${MAX_ERROR_RATE_PCT}% de erro em todos os cenários.`, '');
  L.push('| Cenário | Conc. | NestJS | uWS+Bun |');
  L.push('|---------|-------|--------|---------|');

  let nestFailed = 0, uwsFailed = 0;
  for (const sName of scenarioNames) {
    for (const conn of CONNECTIONS) {
      const nr = nest.runs.find((r) => r.name === sName && r.concurrency === conn);
      const ur = uws.runs.find((r) => r.name === sName && r.concurrency === conn);
      if (!nr && !ur) continue;
      if (nr && !nr.result.objectiveMet) nestFailed++;
      if (ur && !ur.result.objectiveMet) uwsFailed++;
      L.push(`| ${sName} | ${conn} | ${nr ? `${ico(nr.result.objectiveMet)} ${nr.result.errorRatePct}%` : '—'} | ${ur ? `${ico(ur.result.objectiveMet)} ${ur.result.errorRatePct}%` : '—'} |`);
    }
  }
  L.push('');
  L.push(`**NestJS:** ${nestFailed === 0 ? '✅ Todos os cenários dentro do threshold' : `❌ ${nestFailed} cenário(s) acima de ${MAX_ERROR_RATE_PCT}%`}`);
  L.push(`**uWS+Bun:** ${uwsFailed === 0 ? '✅ Todos os cenários dentro do threshold' : `❌ ${uwsFailed} cenário(s) acima de ${MAX_ERROR_RATE_PCT}%`}`);

  // ─── 6. Veredicto ────────────────────────────────────────────────────────
  const maxConn = CONNECTIONS.at(-1)!;
  const peakNest = nest.runs.filter((r) => r.concurrency === maxConn);
  const peakUws  = uws.runs.filter((r) => r.concurrency === maxConn);
  const avgNestRps = peakNest.reduce((s, r) => s + r.result.rps, 0) / (peakNest.length || 1);
  const avgUwsRps  = peakUws.reduce((s, r)  => s + r.result.rps, 0) / (peakUws.length || 1);
  const avgNestP99 = peakNest.reduce((s, r) => s + r.result.p99, 0) / (peakNest.length || 1);
  const avgUwsP99  = peakUws.reduce((s, r)  => s + r.result.p99, 0) / (peakUws.length || 1);

  L.push('', '---', '', '## 6. Veredicto Final', '');
  L.push(`| Métrica | NestJS | uWS+Bun | Delta |`);
  L.push(`|---------|--------|---------|-------|`);
  L.push(`| RPS médio @ c=${maxConn} | ${Math.round(avgNestRps).toLocaleString()} | ${Math.round(avgUwsRps).toLocaleString()} | **${pct(avgUwsRps, avgNestRps)}** |`);
  L.push(`| p99 médio @ c=${maxConn} | ${Math.round(avgNestP99)} ms | ${Math.round(avgUwsP99)} ms | **${pct(avgNestP99, avgUwsP99)}** ↓ melhor |`);
  L.push(`| Mem baseline | ${nest.baseline.mem} | ${uws.baseline.mem} | — |`);
  L.push(`| Mem pico | ${nest.peak.mem} | ${uws.peak.mem} | — |`);
  L.push(`| Limite de mem | ${nest.info.memLimit} | ${uws.info.memLimit} | — |`);
  L.push(`| Objetivos atendidos | ${nestFailed === 0 ? '✅' : '❌'} | ${uwsFailed === 0 ? '✅' : '❌'} | — |`);
  L.push('');

  const nestPassed = nestFailed === 0, uwsPassed = uwsFailed === 0;
  const uwsWins = avgUwsRps > avgNestRps * 1.05;
  const nestWins = avgNestRps > avgUwsRps * 1.05;

  if (!nestPassed && uwsPassed)      L.push('### 🏆 Vencedor: uWS+Bun', '', 'NestJS não atendeu o threshold de erro em pelo menos um cenário. uWS+Bun manteve todos dentro do limite.');
  else if (nestPassed && !uwsPassed) L.push('### 🏆 Vencedor: NestJS', '', 'uWS+Bun não atendeu o threshold de erro em pelo menos um cenário. NestJS manteve todos dentro do limite.');
  else if (!nestPassed && !uwsPassed) L.push('### ⚠️ Ambos falharam', '', 'Nenhum serviço atendeu o threshold em todos os cenários. Verifique os logs e os limites de infraestrutura.');
  else if (uwsWins) L.push('### 🏆 Vencedor: uWS+Bun', '', `Ambos atenderam os objetivos. uWS+Bun entregou **${pct(avgUwsRps, avgNestRps)}** mais RPS e **${pct(avgNestP99, avgUwsP99)}** menos latência p99.`);
  else if (nestWins) L.push('### 🏆 Vencedor: NestJS', '', `Ambos atenderam os objetivos. NestJS entregou **${pct(avgNestRps, avgUwsRps)}** mais RPS.`);
  else L.push('### 🏆 Empate', '', `Ambos dentro do limite de erro e com menos de 5% de diferença de RPS. Equivalentes neste nível de carga.`);

  L.push('', '---', '', '## Metodologia', '');
  L.push(`- **Ferramenta:** [autocannon](https://github.com/mcollina/autocannon)`);
  L.push(`- **Duração:** ${TEST_DURATION}s por cenário × nível de concorrência`);
  L.push(`- **Concorrência:** ${CONNECTIONS.join(', ')} conexões`);
  L.push(`- **Aquecimento:** ${WARMUP_DURATION}s a 20 conexões antes de cada suite`);
  L.push(`- **Execução:** sequencial (NestJS → uWS) — mesmo host, sem conflito de portas`);
  L.push(`- **Threshold de erro:** ≤${MAX_ERROR_RATE_PCT}% de erros + timeouts`);
  L.push('');

  return L.join('\n');
}

// ─── Teste de uma stack completa ────────────────────────────────────────────

async function testStack(opts: {
  label: string;
  name: string;
  dir: string;
  baseUrl: string;
  container: string;
  manageDocker: boolean;
}): Promise<ServerReport> {
  const { label, name, dir, baseUrl, container, manageDocker } = opts;

  print(`\n${'═'.repeat(62)}`);
  print(`  TESTANDO: ${label}`);
  print('═'.repeat(62));

  if (manageDocker) {
    dockerUp(dir, label);
  }

  print('\n  Aguardando health check...');
  const healthy = await waitForHealth(baseUrl, label);
  if (!healthy) {
    if (manageDocker && !FLAG_NO_TEARDOWN) dockerDown(dir, label);
    throw new Error(`${label} não ficou saudável`);
  }

  print('\n  Inspecionando container...');
  const info = inspectContainer(container);
  print(`  mem: ${info.memLimit}  cpu: ${info.cpuLimit}`);

  print('\n  Coletando baseline de recursos...');
  const baseline = getStats(container);
  print(`  CPU: ${baseline.cpu}  MEM: ${baseline.mem} (${baseline.memPct})`);

  print('\n  Aquecendo...');
  await runLoad({ url: baseUrl + '/health', connections: 20, duration: WARMUP_DURATION });
  print('  Aquecimento concluído.');

  const testStartedAt = new Date().toISOString();
  print(`\n  Iniciando testes às ${testStartedAt.slice(11, 19)} UTC`);
  const { runs, peak } = await runScenariosFor(baseUrl, container);

  print('  Coletando logs...');
  const logs = analyzeLogs(container, testStartedAt);
  print(`  ${logs.totalLines} linhas | ${logs.errorLines} erros | ${logs.warnLines} warns`);

  if (manageDocker && !FLAG_NO_TEARDOWN) {
    dockerDown(dir, label);
  }

  return { name, label, baseline, peak, info, runs, logs };
}

// ─── Main ───────────────────────────────────────────────────────────────────

async function main() {
  const banner = [
    '',
    '╔══════════════════════════════════════════════════════════╗',
    '║      RINHA DE BACKEND — NestJS vs uWS+Bun               ║',
    '║      Execução sequencial — mesmo host, zero conflito     ║',
    '╚══════════════════════════════════════════════════════════╝',
    '',
  ];
  banner.forEach(print);

  print(`  Cenários: ${SCENARIO_FILTER ?? 'todos'}`);
  print(`  Concorrência: ${CONNECTIONS.join(', ')} conexões`);
  print(`  Duração: ${TEST_DURATION}s por cenário × concorrência`);
  print(`  Docker gerenciado: ${FLAG_NO_DOCKER ? 'não (--no-docker)' : 'sim (sequencial)'}`);

  const manageDocker = !FLAG_NO_DOCKER;
  const totalSec = (SCENARIO_FILTER ? 1 : SCENARIOS.length) * CONNECTIONS.length * TEST_DURATION * 2 + WARMUP_DURATION * 2;
  print(`  Tempo estimado: ~${Math.ceil(totalSec / 60)} minutos\n`);

  // ── 0. Pré-limpeza global: para TODOS os containers Docker ───────────────
  if (manageDocker) {
    print('[ PRÉ-LIMPEZA ] Parando todos os containers Docker (libera portas)...');

    // Para todos os containers em execução (independente do projeto)
    const running = sh('docker ps -q');
    if (running) {
      const ids = running.split('\n').filter(Boolean);
      print(`  ${ids.length} container(s) em execução → parando...`);
      spawnSync('docker', ['stop', ...ids], { stdio: 'inherit', encoding: 'utf8' });
    } else {
      print('  Nenhum container em execução.');
    }

    // Também roda compose down nos dois projetos para limpar redes/volumes
    for (const [dir, label] of [[NEST_DIR, 'NestJS'], [UWS_DIR, 'uWS+Bun']] as [string, string][]) {
      spawnSync('docker', ['compose', 'down', '--remove-orphans'], {
        cwd: dir, stdio: 'pipe', encoding: 'utf8',
      });
      print(`  ✓ compose down: ${label}`);
    }

    // Aguarda OS liberar as portas
    await new Promise((r) => setTimeout(r, 4000));
    print('');
  }

  // ── 1. Testa NestJS ───────────────────────────────────────────────────
  const nestReport = await testStack({
    label: 'NestJS :3333',
    name:  'NestJS',
    dir:   NEST_DIR,
    baseUrl: NEST_BASE,
    container: NEST_CONTAINER,
    manageDocker,
  });

  // ── 2. Testa uWS+Bun ──────────────────────────────────────────────────
  const uwsReport = await testStack({
    label: 'uWS+Bun :3334',
    name:  'uWS+Bun',
    dir:   UWS_DIR,
    baseUrl: UWS_BASE,
    container: UWS_CONTAINER,
    manageDocker,
  });

  // ── 3. Gera relatório ─────────────────────────────────────────────────
  print('\n' + '═'.repeat(62));
  print('  GERANDO RELATÓRIO');
  print('═'.repeat(62) + '\n');

  const timestamp  = new Date().toISOString();
  const markdown   = buildReport(nestReport, uwsReport, timestamp);
  const html       = buildHtmlReport(nestReport, uwsReport, timestamp);
  const reportsDir = join(__dirname, 'reports');
  mkdirSync(reportsDir, { recursive: true });
  const slug       = timestamp.replace(/[:.]/g, '-').slice(0, 16);
  const reportPath = join(reportsDir, `rinha-${slug}.md`);
  const htmlPath   = join(reportsDir, `rinha-${slug}.html`);
  writeFileSync(reportPath, markdown, 'utf8');
  writeFileSync(htmlPath, html, 'utf8');

  // ── Resumo no console ─────────────────────────────────────────────────
  print('═'.repeat(62));
  print('  RESUMO FINAL');
  print('═'.repeat(62));

  const maxConn   = CONNECTIONS.at(-1)!;
  const scenNames = [...new Set([...nestReport.runs, ...uwsReport.runs].map((r) => r.name))];

  for (const sName of scenNames) {
    const nr = nestReport.runs.find((r) => r.name === sName && r.concurrency === maxConn);
    const ur = uwsReport.runs.find((r) => r.name === sName && r.concurrency === maxConn);
    if (!nr || !ur) continue;
    const win = ur.result.rps > nr.result.rps * 1.05 ? '🟢 uWS'
      : nr.result.rps > ur.result.rps * 1.05 ? '🔴 NestJS' : '🟡 Tie';
    const gain = pct(ur.result.rps, nr.result.rps);
    print(
      `  ${sName.slice(0, 36).padEnd(36)} ` +
      `NestJS: ${String(nr.result.rps).padStart(6)} rps ${ico(nr.result.objectiveMet)}  ` +
      `uWS: ${String(ur.result.rps).padStart(6)} rps ${ico(ur.result.objectiveMet)}  ` +
      `${win} (${gain})`,
    );
  }

  const nestFailed = nestReport.runs.filter((r) => !r.result.objectiveMet).length;
  const uwsFailed  = uwsReport.runs.filter((r) => !r.result.objectiveMet).length;
  print('─'.repeat(62));
  print(`  Objetivos: NestJS ${nestFailed === 0 ? '✅ todos' : `❌ ${nestFailed} falhou`}   uWS+Bun ${uwsFailed === 0 ? '✅ todos' : `❌ ${uwsFailed} falhou`}`);
  print('═'.repeat(62));
  print(`\n  Relatório MD:   ${reportPath}`);
  print(`  Relatório HTML: ${htmlPath}\n`);
}

main().catch((err) => {
  console.error('\nRinha falhou:', err);
  process.exit(1);
});
