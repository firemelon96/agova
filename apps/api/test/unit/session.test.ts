import type { Auth } from '@agova/auth';
import { errorResponseSchema } from '@agova/validation';
import { APIError } from 'better-auth/api';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { requireSession } from '../../src/auth/session';
import { errorHandler } from '../../src/errors';

function appWith(getSession: () => Promise<unknown>) {
  const auth = { api: { getSession } } as unknown as Auth;
  const app = express();
  app.use((req, _res, next) => {
    // errorHandler logs through pino-http's req.log.
    (req as unknown as { log: object }).log = { warn() {}, error() {} };
    next();
  });
  app.get('/', requireSession(auth), (_req, res) => res.json({ ok: true }));
  app.use(errorHandler);
  return app;
}

describe('requireSession', () => {
  it('answers 401 when the session disappears during its refresh (signed out elsewhere)', async () => {
    const app = appWith(() =>
      Promise.reject(APIError.from('UNAUTHORIZED', { message: 'x', code: 'X' })),
    );
    const res = await request(app).get('/');
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('UNAUTHENTICATED');
  });

  it('still treats other failures as server errors', async () => {
    const app = appWith(() => Promise.reject(new Error('database down')));
    expect((await request(app).get('/')).status).toBe(500);
  });
});
