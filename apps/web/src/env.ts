import { z } from 'zod';

// Server-only configuration. Do not import this module from client components; nothing here is
// exposed to the browser (public values would need a NEXT_PUBLIC_ prefix and their own schema).
const serverEnvSchema = z.object({
  API_INTERNAL_URL: z
    .string()
    .refine(
      (value) => /^https?:\/\/[^/]+$/.test(value),
      'Must be an http(s) base URL with no path',
    ),
  // Kumpas's own address (ADR-0017 decision 8). Set: every other host but this machine's own names
  // is a business's domain. Unset: every host shows Kumpas, and no business domain works.
  PUBLIC_ORIGIN: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .refine(
        (value) => /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(value),
        'Must be an http(s) origin with no path',
      )
      .optional(),
  ),
  // Shown on the marketing pages for "Request access" and "Contact". Optional: empty means unset.
  CONTACT_EMAIL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.email('Must be an email address').optional(),
  ),
  // Where photos are served from when they are on Cloudflare R2 (ADR-0018): the API's
  // MEDIA_PUBLIC_URL. Pages may load images from it. Unset: photos come from this app's own
  // origin (kept in memory, local development) or there are none.
  MEDIA_PUBLIC_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      // A host and an optional port only: the value goes into the Content Security Policy.
      .refine(
        (value) => /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(value),
        'Must be an http(s) origin with no path',
      )
      .optional(),
  ),
  // Error reporting to Sentry (PILOT_READINESS D3), from the server only: off when unset. The
  // same project and settings as the API's.
  SENTRY_DSN: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .trim()
      .regex(/^https:\/\/[^\s@/]+@[^\s/]+\/\d+$/, 'Must be a Sentry DSN (https://key@host/project)')
      .optional(),
  ),
  SENTRY_ENVIRONMENT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().max(64).optional(),
  ),
  SENTRY_RELEASE: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().max(64).optional(),
  ),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class EnvError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid web environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'EnvError';
  }
}

/** Validates the web server environment. Messages name the variable, never the value. */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (result.success) {
    return result.data;
  }
  throw new EnvError(
    result.error.issues.map((issue) => {
      const name = String(issue.path[0] ?? 'environment');
      return `${name}: ${issue.code === 'invalid_type' ? 'is required' : issue.message}`;
    }),
  );
}

let cached: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
