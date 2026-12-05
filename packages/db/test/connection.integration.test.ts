import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';
import { createDbClient } from '../src/index';

// Runs against a real PostgreSQL (docker compose locally, a service container in CI).
config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for database integration tests.');
}

const db = createDbClient(databaseUrl);

afterAll(async () => {
  await db.$disconnect();
});

describe('database connection', () => {
  it('executes a query against PostgreSQL', async () => {
    const rows = await db.$queryRaw<{ ok: number }[]>`SELECT 1::int AS ok`;
    expect(rows).toEqual([{ ok: 1 }]);
  });
});
