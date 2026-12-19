import type { Instrumentation } from 'next';

// Runs once when the Next.js server starts. Node-only work lives in instrumentation-node.ts so
// that it is not compiled into the Edge runtime bundle.
export async function register(): Promise<void> {
  if (process.env['NEXT_RUNTIME'] === 'nodejs') {
    const { startErrorReporting, validateEnvOrExit } = await import('./instrumentation-node');
    validateEnvOrExit();
    startErrorReporting();
  }
}

/** Errors thrown while serving a request go to Sentry, from the Node.js runtime only. */
export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (process.env['NEXT_RUNTIME'] !== 'nodejs') return;
  const { reportRequestError } = await import('./instrumentation-node');
  await reportRequestError(...args);
};
