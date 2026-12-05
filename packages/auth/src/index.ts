import type { PrismaClient } from '@agova/db';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';

export interface AuthOptions {
  db: PrismaClient;
  /** Signs cookies and tokens. At least 32 random characters; never commit it. */
  secret: string;
  /**
   * Public origin users visit (the web app, e.g. http://localhost:3000). The browser reaches the
   * API's /api/auth routes through the web app's rewrites, so cookies and redirects use this
   * origin (ADR-0009).
   */
  baseURL: string;
  /** Origins allowed to make state-changing auth requests (CSRF/origin check). */
  trustedOrigins: string[];
}

/**
 * Creates the Better Auth instance. It runs only inside the API, which verifies sessions against
 * PostgreSQL on every request (ADR-0007, ADR-0009).
 */
export function createAuth({ db, secret, baseURL, trustedOrigins }: AuthOptions) {
  return betterAuth({
    database: prismaAdapter(db, { provider: 'postgresql' }),
    secret,
    baseURL,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      // No email provider yet; verification is enabled once one is chosen.
      requireEmailVerification: false,
    },
    telemetry: { enabled: false },
    advanced: {
      // Better Auth disables its origin and CSRF checks by default when it detects a test
      // environment (NODE_ENV=test). Keep them on everywhere so tests exercise production
      // behaviour.
      disableOriginCheck: false,
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
