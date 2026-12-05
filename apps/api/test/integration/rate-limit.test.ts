import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Better Auth rate limiting (security review H1/M1, ADR-0009). Sign-in allows 3 requests per
// 10 seconds per client IP and path. The limiter state is in-process memory, and Vitest runs
// each test file in its own process, so other files do not share these buckets.
const db = integrationDb();
const { app } = buildTestApp({ db });

afterAll(async () => {
  await db.$disconnect();
});

function signIn(forwardedFor: string) {
  return request(app)
    .post('/api/auth/sign-in/email')
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', forwardedFor)
    .send({ email: `nobody-${randomUUID()}@example.test`, password: `Pw-${randomUUID()}` });
}

describe('sign-in rate limiting', () => {
  it('returns 429 with X-Retry-After after 3 attempts from one client within the window', async () => {
    const ip = nextClientIp();
    for (let i = 0; i < 3; i++) {
      expect((await signIn(ip)).status).toBe(401);
    }
    const limited = await signIn(ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['x-retry-after'])).toBeGreaterThan(0);
  });

  it('keeps a separate bucket per client IP', async () => {
    const blocked = nextClientIp();
    for (let i = 0; i < 4; i++) await signIn(blocked);
    expect((await signIn(blocked)).status).toBe(429);
    expect((await signIn(nextClientIp())).status).toBe(401);
  });

  it('does not give a fresh bucket to a forged entry prepended to a forwarding chain', async () => {
    // A multi-value X-Forwarded-For resolves to no client IP, so rotating the leftmost
    // (client-controlled) value lands in one shared bucket instead of bypassing the limit.
    const statuses: number[] = [];
    for (let i = 1; i <= 4; i++) {
      statuses.push((await signIn(`198.51.100.${i}, 10.0.0.1`)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
  });
});
