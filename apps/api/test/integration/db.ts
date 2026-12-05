import { fileURLToPath } from 'node:url';
import { createDbClient, type PrismaClient } from '@agova/db';
import { config } from 'dotenv';

/**
 * Prisma client for integration tests against a real PostgreSQL (docker compose locally, a
 * service container in CI). CI provides DATABASE_URL; locally it comes from the root .env.
 */
export function integrationDb(): PrismaClient {
  config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)), quiet: true });
  const databaseUrl = process.env['DATABASE_URL'];
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required for API integration tests.');
  }
  return createDbClient(databaseUrl);
}
