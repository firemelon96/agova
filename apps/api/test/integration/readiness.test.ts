import { fileURLToPath } from 'node:url';
import { createDbClient } from '@agova/db';
import { readinessResponseSchema } from '@agova/validation';
import { config } from 'dotenv';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { createLogger } from '../../src/logger';

// Runs against a real PostgreSQL (docker compose locally, a service container in CI).
config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)), quiet: true });

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for API integration tests.');
}

const db = createDbClient(databaseUrl);

afterAll(async () => {
  await db.$disconnect();
});

describe('readiness against PostgreSQL', () => {
  it('reports the database as ok', async () => {
    const app = createApp({
      env: { CORS_ALLOWED_ORIGINS: ['http://localhost:3000'] },
      logger: createLogger({ LOG_LEVEL: 'silent' }),
      checkDatabase: async () => {
        await db.$queryRaw`SELECT 1`;
      },
    });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(readinessResponseSchema.parse(res.body).checks.database).toBe('ok');
  });
});
