import { beforeAll, afterAll, describe, it, expect } from 'bun:test';
import { startTestServer, type TestServer } from './helpers/server';

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(() => {
  server?.close();
});

describe('GET /health', () => {
  it('returns 200 with status ok', async () => {
    const res = await fetch(`${server.baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.status).toBe('ok');
    expect(body.service).toBe('micro-backend-uws-test');
    expect(typeof body.uptime).toBe('number');
    expect(body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('includes security headers', async () => {
    const res = await fetch(`${server.baseUrl}/health`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-xss-protection')).toBe('1; mode=block');
  });

  it('includes a unique x-request-id per request', async () => {
    const [r1, r2] = await Promise.all([
      fetch(`${server.baseUrl}/health`),
      fetch(`${server.baseUrl}/health`),
    ]);
    const id1 = r1.headers.get('x-request-id');
    const id2 = r2.headers.get('x-request-id');
    expect(id1).toBeTruthy();
    expect(id2).toBeTruthy();
    expect(id1).not.toBe(id2);
  });

  it('echoes back a provided x-request-id', async () => {
    const customId = 'my-trace-id-abc123';
    const res = await fetch(`${server.baseUrl}/health`, {
      headers: { 'x-request-id': customId },
    });
    expect(res.headers.get('x-request-id')).toBe(customId);
  });
});

describe('GET /metrics', () => {
  it('returns 200 with Prometheus text format', async () => {
    const res = await fetch(`${server.baseUrl}/metrics`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get('content-type') ?? '';
    expect(contentType).toContain('text/plain');
    const body = await res.text();
    expect(body).toContain('process_uptime_seconds');
    expect(body).toContain('process_resident_memory_bytes');
    expect(body).toContain('http_active_requests');
  });

  it('records http_requests_total after a /health call', async () => {
    await fetch(`${server.baseUrl}/health`);
    const res = await fetch(`${server.baseUrl}/metrics`);
    const body = await res.text();
    expect(body).toContain('http_requests_total');
    expect(body).toContain('/health');
  });
});

describe('GET /docs', () => {
  it('returns 200 with Swagger UI HTML', async () => {
    const res = await fetch(`${server.baseUrl}/docs`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('swagger-ui');
  });
});

describe('GET /docs/openapi.json', () => {
  it('returns a valid OpenAPI spec', async () => {
    const res = await fetch(`${server.baseUrl}/docs/openapi.json`);
    expect(res.status).toBe(200);
    const spec = await res.json() as any;
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info).toBeDefined();
    expect(spec.paths).toBeDefined();
  });
});

describe('404 fallback', () => {
  it('returns 404 for unknown routes', async () => {
    const res = await fetch(`${server.baseUrl}/nonexistent-route`);
    expect(res.status).toBe(404);
    const body = await res.json() as any;
    expect(body.code).toBe('NOT_FOUND');
  });
});

describe('CORS', () => {
  it('handles OPTIONS preflight', async () => {
    const res = await fetch(`${server.baseUrl}/health`, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-methods')).toContain('GET');
  });
});
