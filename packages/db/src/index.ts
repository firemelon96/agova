import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

export { PrismaClient };

/**
 * Creates a Prisma client for PostgreSQL. The caller supplies a validated connection URL
 * (apps validate their environment at startup) and owns the client's lifecycle.
 */
export function createDbClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}
