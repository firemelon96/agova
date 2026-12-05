import { Writable } from 'node:stream';
import { createAuth } from '@agova/auth';
import { createDbClient, type PrismaClient } from '@agova/db';
import { createApp } from '../src/app';
import { createLogger } from '../src/logger';

export const WEB_ORIGIN = 'http://localhost:3000';
export const TEST_SECRET = 'test-only-secret-at-least-32-characters-long';

/** A Prisma client that is never queried; unit tests do not touch the database. */
export function unusedDbClient(): PrismaClient {
  return createDbClient('postgresql://unit-tests@127.0.0.1:1/never-connected');
}

interface BuildAppOptions {
  db?: PrismaClient;
  checkDatabase?: () => Promise<void>;
}

/** Builds the app with captured log output, mirroring server.ts wiring. */
export function buildTestApp({ db = unusedDbClient(), checkDatabase }: BuildAppOptions = {}) {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const auth = createAuth({
    db,
    secret: TEST_SECRET,
    baseURL: WEB_ORIGIN,
    trustedOrigins: [WEB_ORIGIN],
  });
  const app = createApp({
    env: { CORS_ALLOWED_ORIGINS: [WEB_ORIGIN] },
    logger: createLogger({ LOG_LEVEL: 'info' }, destination),
    auth,
    checkDatabase: checkDatabase ?? (() => Promise.resolve()),
  });
  return { app, auth, logs: () => lines.join('') };
}
