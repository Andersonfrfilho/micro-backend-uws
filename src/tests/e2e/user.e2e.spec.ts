import { beforeAll, afterAll, describe, it, expect } from 'bun:test';
import { startTestServer, type TestServer } from './helpers/server';

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(() => {
  server?.close();
});

const validUser = {
  name: 'João',
  lastName: 'Silva',
  cpf: '12345678901',
  rg: 'MG1234567',
  email: 'joao.silva@example.com',
  password: 'StrongPass123!',
  gender: 'male',
  birthDate: '1990-05-15',
};

describe('POST /user', () => {
  it('returns 201 with created user on valid input', async () => {
    const res = await fetch(`${server.baseUrl}/user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validUser),
    });
    expect(res.status).toBe(201);
    const body = await res.json() as any;
    expect(body.id).toBe('e2e-user-001');
    expect(body.email).toBe(validUser.email);
    expect(body.active).toBe(true);
    expect(body.passwordHash).toBeUndefined(); // never exposed
  });

  it('returns 422 when required fields are missing', async () => {
    const res = await fetch(`${server.baseUrl}/user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'only-name' }),
    });
    expect(res.status).toBe(422);
    const body = await res.json() as any;
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(body.details)).toBe(true);
  });

  it('returns 422 on invalid email', async () => {
    const res = await fetch(`${server.baseUrl}/user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...validUser, email: 'not-an-email' }),
    });
    expect(res.status).toBe(422);
    const body = await res.json() as any;
    expect(body.details.some((d: any) => d.path.includes('email'))).toBe(true);
  });

  it('returns 422 when password is too short', async () => {
    const res = await fetch(`${server.baseUrl}/user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...validUser, password: 'short' }),
    });
    expect(res.status).toBe(422);
  });

  it('returns 400 on invalid JSON body', async () => {
    const res = await fetch(`${server.baseUrl}/user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not-json{{{',
    });
    expect(res.status).toBe(400);
    const body = await res.json() as any;
    expect(body.code).toBe('BAD_REQUEST');
  });

  it('returns 400 on empty body', async () => {
    const res = await fetch(`${server.baseUrl}/user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '',
    });
    expect(res.status).toBe(400);
  });

  it('includes x-request-id in response', async () => {
    const res = await fetch(`${server.baseUrl}/user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validUser),
    });
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });
});

describe('GET /user', () => {
  it('returns 200 with users array', async () => {
    const res = await fetch(`${server.baseUrl}/user`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.data).toBeDefined();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.source).toBeDefined();
  });
});
