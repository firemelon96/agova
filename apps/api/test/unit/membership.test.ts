import { errorResponseSchema } from '@agova/validation';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { requirePermission } from '../../src/organizations/membership';

/** An app whose "membership" is fixed, to test requirePermission on its own. */
function appWithRole(role: 'OWNER' | 'ADMIN' | 'STAFF' | null) {
  const app = express();
  app.use((_req, res, next) => {
    if (role) {
      res.locals['membership'] = {
        role,
        organization: { id: 'org', name: 'Org', timezone: 'UTC' },
      };
    }
    next();
  });
  app.get('/settings', requirePermission('settings:manage'), (_req, res) => {
    res.json({ reached: true });
  });
  app.use(((err, _req, res, _next) => {
    res.status(500).json({ message: (err as Error).message });
  }) as express.ErrorRequestHandler);
  return app;
}

describe('requirePermission', () => {
  it('lets a role with the permission through', async () => {
    expect((await request(appWithRole('ADMIN')).get('/settings')).body).toEqual({ reached: true });
  });

  it('refuses a role without it with 403 FORBIDDEN', async () => {
    const res = await request(appWithRole('STAFF')).get('/settings');
    expect(res.status).toBe(403);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('FORBIDDEN');
  });

  it('fails closed when mounted without requireMembership', async () => {
    const res = await request(appWithRole(null)).get('/settings');
    expect(res.status).toBe(500);
    expect(res.body).not.toHaveProperty('reached');
  });
});
