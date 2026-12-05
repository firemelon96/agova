import { readinessResponseSchema } from '@agova/validation';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTestApp } from '../helpers';
import { integrationDb } from './db';

const db = integrationDb();

afterAll(async () => {
  await db.$disconnect();
});

describe('readiness against PostgreSQL', () => {
  it('reports the database as ok', async () => {
    const { app } = buildTestApp({
      db,
      checkDatabase: async () => {
        await db.$queryRaw`SELECT 1`;
      },
    });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(readinessResponseSchema.parse(res.body).checks.database).toBe('ok');
  });
});
