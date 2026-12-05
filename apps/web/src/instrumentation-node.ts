import { EnvError, getServerEnv } from './env';

/**
 * Fails fast on invalid configuration. Next.js would otherwise keep serving and answer every
 * request with a 500.
 */
export function validateEnvOrExit(): void {
  try {
    getServerEnv();
  } catch (err) {
    // EnvError messages name variables, never values.
    console.error(err instanceof EnvError ? err.message : 'Failed to load web environment');
    process.exit(1);
  }
}
