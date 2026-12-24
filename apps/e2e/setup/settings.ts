import { resolve } from 'node:path';

/** This workspace. The API runs here, so its email outbox is `apps/e2e/.outbox`. */
export const E2E_DIR = resolve(import.meta.dirname, '..');
export const REPO_DIR = resolve(E2E_DIR, '../..');
export const OUTBOX_DIR = resolve(E2E_DIR, '.outbox');

// Not the ports of `pnpm dev`, so both can run at once.
export const WEB_PORT = 3200;
export const API_PORT = 4200;
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
export const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;

/** The database in compose.yaml, never one from the environment: tests can't reach another. */
export const DATABASE_URL = 'postgresql://e2e:e2e_made_up@127.0.0.1:5440/agova_e2e';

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
};

export const webEnv: Record<string, string> = {
  ...system,
  // The web app's config reads the root .env unless told not to (apps/web/next.config.ts).
  SKIP_ROOT_ENV: 'true',
  NEXT_TELEMETRY_DISABLED: '1',
  API_INTERNAL_URL: API_ORIGIN,
};

/** The business every test may read. A test that changes a business's data makes its own. */
export const OWNER = {
  name: 'Lorna Reyes',
  email: 'owner@island-tours.test',
  password: 'a made-up browser test password',
  business: 'Island Tours E2E',
} as const;
