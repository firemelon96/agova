// Runs once when the Next.js server starts: fail fast on invalid configuration.
// Next.js would otherwise keep serving and answer every request with a 500.
export async function register(): Promise<void> {
  if (process.env['NEXT_RUNTIME'] !== 'nodejs') {
    return;
  }
  const { EnvError, getServerEnv } = await import('./env');
  try {
    getServerEnv();
  } catch (err) {
    // EnvError messages name variables, never values.
    console.error(err instanceof EnvError ? err.message : 'Failed to load web environment');
    process.exit(1);
  }
}
