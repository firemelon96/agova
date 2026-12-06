import {
  authProvidersResponseSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  errorResponseSchema,
  healthResponseSchema,
  readinessResponseSchema,
} from '@agova/validation';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp, WEB_ORIGIN } from '../helpers';

const ALLOWED_ORIGIN = WEB_ORIGIN;

function buildApp(checkDatabase?: () => Promise<void>) {
  return buildTestApp({ ...(checkDatabase ? { checkDatabase } : {}) });
}

describe('GET /api/v1/health', () => {
  it('returns ok with a request ID and security headers', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(healthResponseSchema.parse(res.body)).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    // HTTPS-only belongs to the web app and the edge (L3 review): no includeSubDomains from here.
    expect(res.headers['strict-transport-security']).toBeUndefined();
  });

  it('echoes a safe caller request ID and replaces an unsafe one', async () => {
    const { app } = buildApp();
    const safe = await request(app).get('/api/v1/health').set('x-request-id', 'abc-123');
    expect(safe.headers['x-request-id']).toBe('abc-123');
    const unsafe = await request(app)
      .get('/api/v1/health')
      .set('x-request-id', 'bad id\twith spaces');
    expect(unsafe.headers['x-request-id']).not.toBe('bad id\twith spaces');
  });
});

describe('GET /api/v1/health/ready', () => {
  it('returns 200 when the database check succeeds', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(readinessResponseSchema.parse(res.body)).toEqual({
      status: 'ok',
      checks: { database: 'ok' },
    });
  });

  it('returns 503 when the database check fails', async () => {
    const { app } = buildApp(() => Promise.reject(new Error('connection refused')));
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(readinessResponseSchema.parse(res.body)).toEqual({
      status: 'unavailable',
      checks: { database: 'unavailable' },
    });
  });
});

describe('errors', () => {
  it('returns the standard 404 envelope for unknown routes', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('returns BAD_REQUEST for malformed JSON without leaking parser details', async () => {
    const { app } = buildApp();
    const res = await request(app)
      .post('/api/v1/health')
      .set('content-type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(errorResponseSchema.parse(res.body).error).toMatchObject({
      code: 'BAD_REQUEST',
      message: 'The request could not be processed',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/stack|SyntaxError|at /);
  });

  it('returns PAYLOAD_TOO_LARGE for bodies over the limit', async () => {
    const { app } = buildApp();
    const res = await request(app)
      .post('/api/v1/health')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ data: 'x'.repeat(200 * 1024) }));
    expect(res.status).toBe(413);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('CORS', () => {
  it('allows a listed origin with credentials', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/v1/health').set('origin', ALLOWED_ORIGIN);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not allow an unlisted origin', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/v1/health').set('origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('logging', () => {
  it('writes structured JSON with the request ID and redacts credentials', async () => {
    const { app, logs } = buildApp();
    await request(app)
      .get('/api/v1/health')
      .set('authorization', 'Bearer secret-token-value')
      .set('cookie', 'session=secret-cookie-value')
      .set('x-request-id', 'log-test-1');

    const output = logs();
    expect(output).not.toContain('secret-token-value');
    expect(output).not.toContain('secret-cookie-value');
    expect(output).toContain('[REDACTED]');

    const entry = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { req?: { id?: string } })
      .find((e) => e.req?.id === 'log-test-1');
    expect(entry).toBeDefined();
  });
});

describe('GET /api/v1/auth/providers', () => {
  it('reports Google as disabled without a client', async () => {
    const res = await request(buildTestApp().app).get('/api/v1/auth/providers');
    expect(res.status).toBe(200);
    expect(authProvidersResponseSchema.parse(res.body)).toEqual({ google: false });
  });

  it('reports Google as enabled with a client, and reveals nothing else', async () => {
    const { app } = buildTestApp({
      google: { clientId: 'x.apps.googleusercontent.com', clientSecret: 'test-secret-value' },
    });
    const res = await request(app).get('/api/v1/auth/providers');
    expect(res.body).toEqual({ google: true });
    expect(JSON.stringify(res.body)).not.toContain('apps.googleusercontent.com');
  });
});

describe('password limits', () => {
  it('match the limits the web forms check', () => {
    const { auth } = buildTestApp();
    expect(auth.options.emailAndPassword.minPasswordLength).toBe(PASSWORD_MIN_LENGTH);
    expect(auth.options.emailAndPassword.maxPasswordLength).toBe(PASSWORD_MAX_LENGTH);
  });
});
