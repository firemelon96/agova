import { resolve } from 'node:path';

/** This workspace. The API runs here, so its email outbox is `apps/e2e/.outbox`. */
export const E2E_DIR = resolve(import.meta.dirname, '..');
export const REPO_DIR = resolve(E2E_DIR, '../..');
/** The built API: the server and the operator's commands. */
export const API_DIST = resolve(REPO_DIR, 'apps/api/dist');
export const OUTBOX_DIR = resolve(E2E_DIR, '.outbox');

// Not the ports of `pnpm dev`, so both can run at once.
export const WEB_PORT = 3200;
export const API_PORT = 4200;
export const PAYMONGO_PORT = 4300;
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
export const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;

/** Businesses' made-up domains sit under this name, which the tests' browser sends to the web app. */
export const OWN_DOMAINS = 'own-domain.test';
/**
 * Kumpas's address as businesses' domains see it. Not localhost, where the web app listens:
 * Next.js drops the host from a redirect to that address, which never happens on the server.
 */
export const KUMPAS_ORIGIN = `http://kumpas.${OWN_DOMAINS}:${WEB_PORT}`;

/** The stand-in for PayMongo's API (paymongo-stand-in.ts). */
export const PAYMONGO_ORIGIN = `http://127.0.0.1:${PAYMONGO_PORT}`;
/** Its payment page: a made-up address that only the tests' browser answers (tests/paymongo.ts). */
export const CHECKOUT_ORIGIN = 'https://checkout.stand-in.test';

/** The database in compose.yaml, never one from the environment: tests can't reach another. */
export const DATABASE_URL = 'postgresql://e2e:e2e_made_up@127.0.0.1:5440/agova_e2e';

/** Where the marketing site's "Request access" form is emailed. */
export const CONTACT_EMAIL = 'team@example.test';

/** What the programs need to run at all. Nothing else is passed on from the developer's shell. */
const system = Object.fromEntries(
  ['PATH', 'HOME', 'TMPDIR', 'PNPM_HOME'].flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value]];
  }),
);

/** Made-up settings, written here in full: the root .env is never read by the apps under test. */
export const apiEnv: Record<string, string> = {
  ...system,
  // Not production, which refuses the email outbox and a stand-in for PayMongo.
  NODE_ENV: 'development',
  API_HOST: '127.0.0.1',
  API_PORT: String(API_PORT),
  DATABASE_URL,
  CORS_ALLOWED_ORIGINS: WEB_ORIGIN,
  LOG_LEVEL: 'warn',
  BETTER_AUTH_SECRET: 'e2e-made-up-secret-used-only-by-browser-tests',
  BETTER_AUTH_URL: WEB_ORIGIN,
  EMAIL_TRANSPORT: 'outbox',
  CONTACT_EMAIL,
  PAYMENT_KEYS_SECRET: 'e2e-made-up-payment-secret-used-only-by-browser-tests',
  PAYMONGO_API_URL: PAYMONGO_ORIGIN,
  // Turns businesses' own domains on. A documentation address: nothing answers there.
  DOMAIN_TARGET_IP: '203.0.113.10',
};

export const webEnv: Record<string, string> = {
  ...system,
  // The web app's config reads the root .env unless told not to (apps/web/next.config.ts).
  SKIP_ROOT_ENV: 'true',
  NEXT_TELEMETRY_DISABLED: '1',
  API_INTERNAL_URL: API_ORIGIN,
  // Every other host is a business's own domain.
  PUBLIC_ORIGIN: KUMPAS_ORIGIN,
  CONTACT_EMAIL,
};
