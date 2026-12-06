import { randomUUID } from 'node:crypto';
import {
  createCredentialUser,
  SESSION_EXPIRES_IN_SECONDS,
  SESSION_UPDATE_AGE_SECONDS,
} from '@agova/auth';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Sliding sessions (ADR-0009, review L2): when Better Auth refreshes a session during an
// /api/v1 request, the new cookie reaches the browser.
const db = integrationDb();
const { app, auth } = buildTestApp({ db });
const email = `refresh-${randomUUID()}@example.test`;
const password = `Pw-${randomUUID()}`;

function setCookies(res: request.Response): string[] {
  const value = res.headers['set-cookie'] as unknown as string[] | string | undefined;
  return Array.isArray(value) ? value : value ? [value] : [];
}

function sessionCookieHeader(res: request.Response): string | undefined {
  return setCookies(res).find((h) => h.startsWith('better-auth.session_token='));
}

/** Signs in and returns the cookie ("name=value") and the session row's token. */
async function signIn(): Promise<{ cookie: string; token: string }> {
  const res = await request(app)
    .post('/api/auth/sign-in/email')
    .set('x-forwarded-for', nextClientIp())
    .set('origin', WEB_ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  const cookie = (sessionCookieHeader(res) ?? '').split(';')[0] ?? '';
  const value = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
  return { cookie, token: value.slice(0, value.indexOf('.')) };
}

/** Makes the session look as if it was last refreshed `seconds` ago. */
async function lastRefreshed(token: string, seconds: number) {
  const expiresAt = new Date(Date.now() + (SESSION_EXPIRES_IN_SECONDS - seconds) * 1000);
  await db.session.update({ where: { token }, data: { expiresAt } });
}

async function expiresAt(token: string): Promise<number> {
  return (await db.session.findUniqueOrThrow({ where: { token } })).expiresAt.getTime();
}

beforeAll(async () => {
  await createCredentialUser(auth, { email, password, name: 'Refresh User', emailVerified: true });
});

afterAll(async () => {
  await db.user.deleteMany({ where: { email } });
  await db.$disconnect();
});

describe('session refresh through /api/v1', () => {
  it('sends no cookie while the session is less than a day old', async () => {
    const { cookie } = await signIn();
    const res = await request(app).get('/api/v1/me').set('cookie', cookie);
    expect(res.status).toBe(200);
    expect(sessionCookieHeader(res)).toBeUndefined();
  });

  it('passes on the refreshed cookie once a day, with the full lifetime', async () => {
    const { cookie, token } = await signIn();
    await lastRefreshed(token, SESSION_UPDATE_AGE_SECONDS + 60);
    const before = await expiresAt(token);

    const res = await request(app).get('/api/v1/me').set('cookie', cookie);
    expect(res.status).toBe(200);
    const header = sessionCookieHeader(res) ?? '';
    expect(header).toContain(`Max-Age=${SESSION_EXPIRES_IN_SECONDS}`);
    expect(header).toMatch(/HttpOnly/i);
    // Same session, same token: only the expiry moves.
    expect(header.split(';')[0]).toBe(cookie);
    const after = await expiresAt(token);
    expect(after - before).toBeGreaterThan((SESSION_UPDATE_AGE_SECONDS - 120) * 1000);
    expect(Math.abs(after - (Date.now() + SESSION_EXPIRES_IN_SECONDS * 1000))).toBeLessThan(60_000);

    const again = await request(app).get('/api/v1/me').set('cookie', cookie);
    expect(sessionCookieHeader(again)).toBeUndefined();
  });

  it('does the same on organization routes', async () => {
    const { cookie, token } = await signIn();
    await lastRefreshed(token, SESSION_UPDATE_AGE_SECONDS + 60);
    const res = await request(app).get('/api/v1/organizations').set('cookie', cookie);
    expect(res.status).toBe(200);
    expect(sessionCookieHeader(res)).toContain(`Max-Age=${SESSION_EXPIRES_IN_SECONDS}`);
  });

  it('refreshes through /api/v1/session, which answers 204 without a body', async () => {
    const { cookie, token } = await signIn();
    expect((await request(app).get('/api/v1/session').set('cookie', cookie)).status).toBe(204);
    await lastRefreshed(token, SESSION_UPDATE_AGE_SECONDS + 60);
    const res = await request(app).get('/api/v1/session').set('cookie', cookie);
    expect(res.status).toBe(204);
    expect(sessionCookieHeader(res)).toContain(`Max-Age=${SESSION_EXPIRES_IN_SECONDS}`);
    expect((await request(app).get('/api/v1/session')).status).toBe(401);
  });

  it('marks signed-in responses as never cacheable', async () => {
    const { cookie } = await signIn();
    for (const path of ['/api/v1/me', '/api/v1/session', '/api/v1/organizations']) {
      const res = await request(app).get(path).set('cookie', cookie);
      expect(res.headers['cache-control']).toBe('private, no-store');
    }
  });

  it('tells the browser to delete the cookie of an expired session', async () => {
    const { cookie, token } = await signIn();
    await db.session.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await request(app).get('/api/v1/me').set('cookie', cookie);
    expect(res.status).toBe(401);
    expect(sessionCookieHeader(res)).toMatch(/Max-Age=0/);
  });
});
