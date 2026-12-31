import { errorResponseSchema } from '@agova/validation';
import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ownDomainOrigin, requireTrustedOrigin } from '../../src/origin-check';
import { buildTestApp, WEB_ORIGIN } from '../helpers';

/** A tiny app with one write route, to show which requests reach the handler. */
function writeApp() {
  const app = express();
  const logger = pino({ level: 'silent' });
  app.use((req, _res, next) => {
    req.log = logger;
    next();
  });
  app.use(requireTrustedOrigin([WEB_ORIGIN]));
  app.all('/thing', (_req, res) => {
    res.status(200).json({ reached: true });
  });
  return app;
}

describe('requireTrustedOrigin', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)(
    'lets a %s from the trusted origin reach the handler',
    async (method) => {
      const res = await request(writeApp())
        [method.toLowerCase() as 'post']('/thing')
        .set('origin', WEB_ORIGIN)
        .set('cookie', 'better-auth.session_token=x');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ reached: true });
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)(
    'refuses a %s from another origin',
    async (method) => {
      const res = await request(writeApp())
        [method.toLowerCase() as 'post']('/thing')
        .set('origin', 'https://evil.example')
        .set('cookie', 'better-auth.session_token=x');
      expect(res.status).toBe(403);
      expect(errorResponseSchema.parse(res.body).error.code).toBe('FORBIDDEN');
    },
  );

  it('refuses Origin: null, a look-alike origin, and an origin with a path', async () => {
    for (const origin of ['null', 'http://localhost:3000.evil.example', `${WEB_ORIGIN}/`]) {
      const res = await request(writeApp()).post('/thing').set('origin', origin);
      expect(res.status, origin).toBe(403);
    }
  });

  it('refuses a write without Origin that carries a cookie', async () => {
    const res = await request(writeApp())
      .post('/thing')
      .set('cookie', 'better-auth.session_token=x');
    expect(res.status).toBe(403);
  });

  it('refuses a write without Origin that the browser marks cross-site', async () => {
    const res = await request(writeApp()).post('/thing').set('sec-fetch-site', 'cross-site');
    expect(res.status).toBe(403);
  });

  it('lets a cookie-less, Origin-less write through (not a CSRF vector)', async () => {
    const res = await request(writeApp()).post('/thing');
    expect(res.status).toBe(200);
  });

  it('does not check GET, HEAD or OPTIONS', async () => {
    const app = writeApp();
    for (const method of ['get', 'head', 'options'] as const) {
      const res = await request(app)
        [method]('/thing')
        .set('origin', 'https://evil.example')
        .set('cookie', 'better-auth.session_token=x');
      expect(res.status, method).toBe(200);
    }
  });
});

describe('requireTrustedOrigin with guest pages elsewhere', () => {
  const shop = 'https://shop.example';
  const app = express();
  app.use((req, _res, next) => {
    req.log = pino({ level: 'silent' });
    next();
  });
  app.use(
    requireTrustedOrigin([WEB_ORIGIN], (req, origin) =>
      Promise.resolve(req.path === '/guest' && origin === shop),
    ),
  );
  app.all('/*splat', (_req, res) => {
    res.json({ from: ownDomainOrigin(res) });
  });

  it('lets only what it is told is a guest’s write through, and says from where', async () => {
    expect((await request(app).post('/guest').set('origin', shop)).body).toEqual({ from: shop });
    expect((await request(app).post('/guest').set('origin', WEB_ORIGIN)).body).toEqual({
      from: null,
    });
    expect((await request(app).post('/other').set('origin', shop)).status).toBe(403);
    expect((await request(app).post('/guest').set('origin', 'null')).status).toBe(403);
  });
});

describe('/api/v1 origin check (app wiring)', () => {
  it('refuses a cross-site write before any route, and logs it', async () => {
    const { app, logs } = buildTestApp();
    const res = await request(app)
      .post('/api/v1/me')
      .set('origin', 'https://evil.example')
      .set('cookie', 'better-auth.session_token=forged');
    expect(res.status).toBe(403);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('FORBIDDEN');
    expect(logs()).toContain('Refused a cross-site write request');
  });

  it('lets a same-origin write through to routing', async () => {
    const { app } = buildTestApp();
    const res = await request(app).post('/api/v1/me').set('origin', WEB_ORIGIN);
    expect(res.status).toBe(404);
  });

  it('leaves /api/auth to Better Auth', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/auth/ok').set('origin', 'https://evil.example');
    expect(res.status).toBe(200);
  });
});
