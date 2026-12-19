import { createErrorReporter, type ErrorReporter } from '@agova/error-reporting';
import type { Instrumentation } from 'next';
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

let reporter: ErrorReporter | undefined;

/** Starts error reporting to Sentry when SENTRY_DSN is set (PILOT_READINESS D3). */
export function startErrorReporting(): void {
  const env = getServerEnv();
  reporter = createErrorReporter({
    dsn: env.SENTRY_DSN,
    service: 'web',
    environment: env.SENTRY_ENVIRONMENT ?? process.env['NODE_ENV'] ?? 'production',
    release: env.SENTRY_RELEASE,
  });
}

/**
 * Reports an error that a page, route handler, server action or the proxy threw. Only the route's
 * pattern (/b/[slug]/bookings/[reference], never the path or query), its kind and the error's
 * digest, which the visitor's error page shows, go with it; no header.
 */
export const reportRequestError: Instrumentation.onRequestError = (err, request, context) => {
  const digest =
    typeof err === 'object' && err !== null && 'digest' in err && typeof err.digest === 'string'
      ? err.digest
      : undefined;
  reporter?.capture(err, {
    method: request.method,
    route: context.routePath,
    routeType: context.routeType,
    digest,
  });
};
