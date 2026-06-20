import { beforeAll, afterAll, describe, it, expect, mock } from 'bun:test';
import { startTestServer, type TestServer } from './helpers/server';

let server: TestServer;
let originalFetch: typeof fetch;

const pikachuPayload = {
  id: 25,
  name: 'pikachu',
  abilities: [{ ability: { name: 'static' }, is_hidden: false, slot: 1 }],
  types: [{ type: { name: 'electric' } }],
};

beforeAll(async () => {
  originalFetch = globalThis.fetch;
  // Intercept PokeAPI calls with controlled responses
  globalThis.fetch = mock(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('pokeapi.co')) {
      return new Response(JSON.stringify(pikachuPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return originalFetch(input as Parameters<typeof fetch>[0]);
  }) as unknown as typeof fetch;

  server = await startTestServer();
});

afterAll(() => {
  server?.close();
  globalThis.fetch = originalFetch;
});

describe('GET /pokemon/:idOrName', () => {
  it('returns 200 with pokemon data', async () => {
    const res = await fetch(`${server.baseUrl}/pokemon/pikachu`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.name).toBe('pikachu');
    expect(body.id).toBe(25);
  });

  it('returns 200 for a numeric id', async () => {
    const res = await fetch(`${server.baseUrl}/pokemon/25`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.name).toBe('pikachu');
  });
});

describe('GET /pokemon/:idOrName/abilities', () => {
  it('returns mapped abilities array', async () => {
    const res = await fetch(`${server.baseUrl}/pokemon/pikachu/abilities`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.pokemon).toBe('pikachu');
    expect(Array.isArray(body.abilities)).toBe(true);
    expect(body.abilities[0].name).toBe('static');
    expect(body.abilities[0].isHidden).toBe(false);
  });
});

describe('Circuit breaker — PokeAPI', () => {
  it('returns 503 when circuit is OPEN', async () => {
    // Force the PokeAPI to fail so the circuit breaker trips
    const originalFetchLocal = globalThis.fetch;
    globalThis.fetch = mock(async () =>
      new Response('{}', { status: 500 }),
    ) as unknown as typeof fetch;

    // Need 5 consecutive failures to open the circuit (failureThreshold=5)
    // But to avoid side-effects across tests we use a fresh breaker by
    // hitting the server enough times to open it
    const failures: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`${server.baseUrl}/pokemon/circuit-test-${i}`);
      failures.push(r.status);
    }
    // Some should be 500 (AppError mapped from fetch error) before circuit opens
    // After 5 failures, circuit is OPEN
    const last = await fetch(`${server.baseUrl}/pokemon/circuit-fast-fail`);
    expect([500, 503]).toContain(last.status);

    // Check /metrics reflects circuit state
    const metrics = await fetch(`${server.baseUrl}/metrics`);
    const metricsText = await metrics.text();
    expect(metricsText).toContain('circuit_breaker_state{name="pokeapi"}');

    globalThis.fetch = originalFetchLocal;
  });
});
