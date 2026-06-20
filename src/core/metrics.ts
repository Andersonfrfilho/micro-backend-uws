import { getAllCircuitBreakers } from './circuit-breaker';

let activeRequests = 0;
const requestCounters = new Map<string, number>();
const requestDurations = new Map<string, { sum: number; count: number }>();

export function incrementActive(): void {
  activeRequests++;
}

export function decrementActive(): void {
  if (activeRequests > 0) activeRequests--;
}

export function getActiveRequests(): number {
  return activeRequests;
}

export function recordRequest(
  method: string,
  route: string,
  statusCode: number,
  durationMs: number,
): void {
  const cKey = `${method}#${route}#${statusCode}`;
  requestCounters.set(cKey, (requestCounters.get(cKey) ?? 0) + 1);

  const dKey = `${method}#${route}`;
  const prev = requestDurations.get(dKey) ?? { sum: 0, count: 0 };
  requestDurations.set(dKey, { sum: prev.sum + durationMs, count: prev.count + 1 });
}

function formatLabels(obj: Record<string, string>): string {
  return Object.entries(obj)
    .map(([k, v]) => `${k}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(',');
}

export function renderPrometheus(): string {
  const lines: string[] = [];
  const mem = process.memoryUsage();

  lines.push('# HELP process_uptime_seconds Process uptime in seconds');
  lines.push('# TYPE process_uptime_seconds gauge');
  lines.push(`process_uptime_seconds ${process.uptime().toFixed(3)}`);
  lines.push('');

  lines.push('# HELP process_resident_memory_bytes Resident set size in bytes');
  lines.push('# TYPE process_resident_memory_bytes gauge');
  lines.push(`process_resident_memory_bytes ${mem.rss}`);
  lines.push('');

  lines.push('# HELP process_heap_used_bytes V8 heap used in bytes');
  lines.push('# TYPE process_heap_used_bytes gauge');
  lines.push(`process_heap_used_bytes ${mem.heapUsed}`);
  lines.push('');

  lines.push('# HELP http_active_requests Current in-flight HTTP requests');
  lines.push('# TYPE http_active_requests gauge');
  lines.push(`http_active_requests ${activeRequests}`);
  lines.push('');

  if (requestCounters.size > 0) {
    lines.push('# HELP http_requests_total Total HTTP requests by method, route, and status');
    lines.push('# TYPE http_requests_total counter');
    for (const [key, count] of requestCounters.entries()) {
      const [method, route, status] = key.split('#');
      lines.push(`http_requests_total{${formatLabels({ method, route, status })}} ${count}`);
    }
    lines.push('');
  }

  if (requestDurations.size > 0) {
    lines.push('# HELP http_request_duration_ms_sum Sum of request durations (milliseconds)');
    lines.push('# TYPE http_request_duration_ms_sum counter');
    lines.push('# HELP http_request_duration_ms_count Total observed requests');
    lines.push('# TYPE http_request_duration_ms_count counter');
    for (const [key, { sum, count }] of requestDurations.entries()) {
      const [method, route] = key.split('#');
      const l = formatLabels({ method, route });
      lines.push(`http_request_duration_ms_sum{${l}} ${sum.toFixed(3)}`);
      lines.push(`http_request_duration_ms_count{${l}} ${count}`);
    }
    lines.push('');
  }

  const cbs = getAllCircuitBreakers();
  if (cbs.length > 0) {
    const stateNum: Record<string, number> = { CLOSED: 0, HALF_OPEN: 1, OPEN: 2 };
    lines.push('# HELP circuit_breaker_state Circuit breaker state (0=CLOSED, 1=HALF_OPEN, 2=OPEN)');
    lines.push('# TYPE circuit_breaker_state gauge');
    for (const cb of cbs) {
      lines.push(`circuit_breaker_state{${formatLabels({ name: cb.name })}} ${stateNum[cb.currentState] ?? 0}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
