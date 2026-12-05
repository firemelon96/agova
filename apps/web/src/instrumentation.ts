// Runs once when the Next.js server starts. Node-only work lives in instrumentation-node.ts so
// that it is not compiled into the Edge runtime bundle.
export async function register(): Promise<void> {
  if (process.env['NEXT_RUNTIME'] === 'nodejs') {
    const { validateEnvOrExit } = await import('./instrumentation-node');
    validateEnvOrExit();
  }
}
