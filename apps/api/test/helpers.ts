import { Writable } from 'node:stream';
import { createAuth, type GoogleClient } from '@agova/auth';
import { createDbClient, type PrismaClient } from '@agova/db';
import { createMemorySender, type EmailSender } from '@agova/notifications';
import { createApp } from '../src/app';
import { createLogger } from '../src/logger';

export const WEB_ORIGIN = 'http://localhost:3000';
export const TEST_SECRET = 'test-only-secret-at-least-32-characters-long';

let lastClientOctet = 0;

/**
 * A distinct client IP (documentation range 203.0.113.0/24) for each call. Sent as
 * X-Forwarded-For so tests do not share Better Auth's per-IP rate-limit buckets.
 */
export function nextClientIp(): string {
  lastClientOctet += 1;
  if (lastClientOctet > 254) throw new Error('nextClientIp: out of test addresses');
  return `203.0.113.${lastClientOctet}`;
}

/** A Prisma client that is never queried; unit tests do not touch the database. */
export function unusedDbClient(): PrismaClient {
  return createDbClient('postgresql://unit-tests@127.0.0.1:1/never-connected');
}

interface BuildAppOptions {
  db?: PrismaClient;
  checkDatabase?: () => Promise<void>;
  /** Defaults to an in-memory sender, returned as `emails`. */
  emailSender?: EmailSender;
  /** Enables Google sign-in with a test client (ADR-0011). */
  google?: GoogleClient;
}

/** Builds the app with captured log output, mirroring server.ts wiring. */
export function buildTestApp({
  db = unusedDbClient(),
  checkDatabase,
  emailSender,
  google,
}: BuildAppOptions = {}) {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const emails = createMemorySender();
  const emailErrors: { error: unknown; kind: string }[] = [];
  const sender = emailSender ?? emails;
  const auth = createAuth({
    db,
    secret: TEST_SECRET,
    baseURL: WEB_ORIGIN,
    trustedOrigins: [WEB_ORIGIN],
    emailSender: sender,
    onEmailError: (error, kind) => emailErrors.push({ error, kind }),
    google,
  });
  const app = createApp({
    env: {
      CORS_ALLOWED_ORIGINS: [WEB_ORIGIN],
      BETTER_AUTH_URL: WEB_ORIGIN,
      BETTER_AUTH_SECRET: TEST_SECRET,
    },
    logger: createLogger({ LOG_LEVEL: 'info' }, destination),
    auth,
    db,
    emailSender: sender,
    checkDatabase: checkDatabase ?? (() => Promise.resolve()),
  });
  return { app, auth, emails, emailErrors, logs: () => lines.join('') };
}
