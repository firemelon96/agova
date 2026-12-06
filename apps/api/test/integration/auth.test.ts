import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { errorResponseSchema, meResponseSchema } from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Session verification against real PostgreSQL (ADR-0007, ADR-0009).
const db = integrationDb();
const { app, auth, logs } = buildTestApp({ db });

const email = `spike-${randomUUID()}@example.test`;
const password = `Pw-${randomUUID()}`;
let sessionCookie = '';

/** Extracts "name=value" of the session cookie from Set-Cookie headers. */
function sessionCookieFrom(setCookie: string[] | string | undefined): string {
  const headers = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const header = headers.find((h) => h.startsWith('better-auth.session_token='));
  if (!header) throw new Error('No session cookie in response');
  return header.split(';')[0] ?? '';
}

beforeAll(async () => {
  // Public sign-up is disabled (invite-only); create the account the way the operator does.
  await createCredentialUser(auth, { email, password, name: 'Spike User', emailVerified: true });
  const res = await request(app)
    .post('/api/auth/sign-in/email')
    .set('x-forwarded-for', nextClientIp())
    .set('origin', WEB_ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  sessionCookie = sessionCookieFrom(res.headers['set-cookie']);
});

afterAll(async () => {
  await db.user.deleteMany({ where: { email } });
  await db.$disconnect();
});

describe('session cookie', () => {
  it('is HttpOnly and SameSite=Lax (Secure is added only in production / https)', async () => {
    const res = await request(app)
      .post('/api/auth/sign-in/email')
      .set('x-forwarded-for', nextClientIp())
      .set('origin', WEB_ORIGIN)
      .send({ email, password });
    expect(res.status).toBe(200);
    const headers = res.headers['set-cookie'] as unknown as string[];
    const header = headers.find((h) => h.startsWith('better-auth.session_token=')) ?? '';
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/SameSite=Lax/i);
    expect(header).not.toMatch(/Domain=/i);
  });

  it('is backed by a session row in PostgreSQL', async () => {
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    expect(await db.session.count({ where: { userId: user.id } })).toBeGreaterThanOrEqual(1);
  });
});

describe('GET /api/v1/me', () => {
  it('returns 401 UNAUTHENTICATED without a cookie', async () => {
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('UNAUTHENTICATED');
  });

  it('returns 401 with a tampered cookie', async () => {
    const [name, value = ''] = sessionCookie.split('=');
    const tampered = `${name}=${value.slice(0, -4)}AAAA`;
    const res = await request(app).get('/api/v1/me').set('cookie', tampered);
    expect(res.status).toBe(401);
  });

  it('returns the user with a valid session', async () => {
    const res = await request(app).get('/api/v1/me').set('cookie', sessionCookie);
    expect(res.status).toBe(200);
    const body = meResponseSchema.parse(res.body);
    expect(body.user.email).toBe(email);
    expect(body.signInMethods.map((m) => m.provider)).toEqual(['password']);
  });
});

describe('origin checks', () => {
  it('rejects sign-in from an untrusted origin without setting a cookie', async () => {
    const res = await request(app)
      .post('/api/auth/sign-in/email')
      .set('x-forwarded-for', nextClientIp())
      .set('origin', 'https://evil.example')
      .send({ email, password });
    expect(res.status).toBe(403);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('rejects a cross-site state change that carries a valid cookie (CSRF)', async () => {
    const res = await request(app)
      .post('/api/auth/sign-out')
      .set('origin', 'https://evil.example')
      .set('cookie', sessionCookie);
    expect(res.status).toBe(403);
    // The session survives the forged request.
    expect((await request(app).get('/api/v1/me').set('cookie', sessionCookie)).status).toBe(200);
  });

  it('refuses a cross-site /api/v1 write that carries a valid cookie (review M4)', async () => {
    for (const headers of [
      { origin: 'https://evil.example' },
      { origin: 'null' },
      { 'sec-fetch-site': 'cross-site' },
      {},
    ]) {
      const res = await request(app).post('/api/v1/me').set(headers).set('cookie', sessionCookie);
      expect(res.status, JSON.stringify(headers)).toBe(403);
    }
    // The same cookie from the web app gets past the check (no write route exists yet).
    const sameOrigin = await request(app)
      .post('/api/v1/me')
      .set('origin', WEB_ORIGIN)
      .set('cookie', sessionCookie);
    expect(sameOrigin.status).toBe(404);
    // Reads are not checked, and the session survives.
    const read = await request(app)
      .get('/api/v1/me')
      .set('origin', 'https://evil.example')
      .set('cookie', sessionCookie);
    expect(read.status).toBe(200);
  });

  it('rejects a cross-site navigation login (Fetch Metadata)', async () => {
    const res = await request(app)
      .post('/api/auth/sign-in/email')
      .set('x-forwarded-for', nextClientIp())
      .set('sec-fetch-site', 'cross-site')
      .set('sec-fetch-mode', 'navigate')
      .send({ email, password });
    expect(res.status).toBe(403);
  });
});

describe('sign-out', () => {
  it('revokes the session immediately', async () => {
    const signIn = await request(app)
      .post('/api/auth/sign-in/email')
      .set('x-forwarded-for', nextClientIp())
      .set('origin', WEB_ORIGIN)
      .send({ email, password });
    const cookie = sessionCookieFrom(signIn.headers['set-cookie']);
    expect((await request(app).get('/api/v1/me').set('cookie', cookie)).status).toBe(200);

    const signOut = await request(app)
      .post('/api/auth/sign-out')
      .set('origin', WEB_ORIGIN)
      .set('cookie', cookie);
    expect(signOut.status).toBe(200);

    expect((await request(app).get('/api/v1/me').set('cookie', cookie)).status).toBe(401);
  });
});

describe('logging', () => {
  it('never writes session tokens or passwords to logs', () => {
    const token = decodeURIComponent(sessionCookie.split('=')[1] ?? '').split('.')[0] ?? '';
    expect(token.length).toBeGreaterThan(10);
    const output = logs();
    expect(output).not.toContain(token);
    expect(output).not.toContain(password);
  });
});
