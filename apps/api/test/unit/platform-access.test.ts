import { errorResponseSchema } from '@agova/validation';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { RECENT_SIGN_IN_SECONDS } from '../../src/organizations/recent-sign-in';
import { isOperator, requireOperator } from '../../src/platform/access';

const OPERATORS = ['owner@kumpas.example'];
const NOW_ISH = () => new Date(Date.now() - 60 * 1000);
const STALE = () => new Date(Date.now() - (RECENT_SIGN_IN_SECONDS + 60) * 1000);

interface FakeUser {
  email: string;
  emailVerified: boolean;
}

/** An app whose "session" is fixed, to test requireOperator on its own. */
function appWith(user: FakeUser | null, signedInAt: Date = NOW_ISH(), operators = OPERATORS) {
  const app = express();
  app.use((_req, res, next) => {
    if (user) res.locals['session'] = { user, session: { createdAt: signedInAt } };
    next();
  });
  app.get('/overview', requireOperator(operators), (_req, res) => {
    res.json({ reached: true });
  });
  app.use(((err, _req, res, _next) => {
    res.status(500).json({ message: (err as Error).message });
  }) as express.ErrorRequestHandler);
  return app;
}

describe('isOperator', () => {
  it('accepts a verified email on the list, whatever its case', () => {
    expect(isOperator({ email: 'Owner@Kumpas.Example', emailVerified: true }, OPERATORS)).toBe(
      true,
    );
  });

  it('refuses an email that is not verified', () => {
    expect(isOperator({ email: 'owner@kumpas.example', emailVerified: false }, OPERATORS)).toBe(
      false,
    );
  });

  it('refuses an email not on the list, and everyone when the list is empty', () => {
    expect(isOperator({ email: 'admin@business.example', emailVerified: true }, OPERATORS)).toBe(
      false,
    );
    expect(isOperator({ email: 'owner@kumpas.example', emailVerified: true }, [])).toBe(false);
  });

  it('matches whole addresses only', () => {
    const user = { email: 'owner@kumpas.example.evil', emailVerified: true };
    expect(isOperator(user, OPERATORS)).toBe(false);
    expect(isOperator({ email: 'kumpas.example', emailVerified: true }, OPERATORS)).toBe(false);
  });
});

describe('requireOperator', () => {
  it('lets an operator with a recent sign-in through', async () => {
    const res = await request(appWith({ email: 'owner@kumpas.example', emailVerified: true })).get(
      '/overview',
    );
    expect(res.body).toEqual({ reached: true });
  });

  it('answers 404 NOT_FOUND, as for an unknown route, to anyone else', async () => {
    for (const app of [
      appWith({ email: 'admin@business.example', emailVerified: true }),
      appWith({ email: 'owner@kumpas.example', emailVerified: false }),
      appWith({ email: 'owner@kumpas.example', emailVerified: true }, NOW_ISH(), []),
    ]) {
      const res = await request(app).get('/overview');
      expect(res.status).toBe(404);
      expect(errorResponseSchema.parse(res.body).error).toMatchObject({
        code: 'NOT_FOUND',
        message: 'Route not found',
      });
    }
  });

  it('asks an operator with an old sign-in to sign in again', async () => {
    const res = await request(
      appWith({ email: 'owner@kumpas.example', emailVerified: true }, STALE()),
    ).get('/overview');
    expect(res.status).toBe(403);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('REAUTH_REQUIRED');
  });

  it('never tells a non-operator that a sign-in is too old', async () => {
    const res = await request(
      appWith({ email: 'admin@business.example', emailVerified: true }, STALE()),
    ).get('/overview');
    expect(res.status).toBe(404);
  });

  it('fails closed when mounted without requireSession', async () => {
    const res = await request(appWith(null)).get('/overview');
    expect(res.status).toBe(500);
    expect(res.body).not.toHaveProperty('reached');
  });
});
