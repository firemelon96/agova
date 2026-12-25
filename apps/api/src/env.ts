import { z } from 'zod';

const origin = z
  .string()
  .trim()
  .refine((value) => {
    try {
      // Only bare origins (scheme://host[:port]) are allowed: no paths, no wildcards.
      return new URL(value).origin === value;
    } catch {
      return false;
    }
  }, 'Each entry must be an origin such as http://localhost:3000 (no path, no wildcard)');

// "Display Name <address@domain>", as Resend expects for the sender.
const SENDER = /^[^<>\r\n]+ <[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>$/;

/** Sender used by the development outbox when EMAIL_FROM is not set. */
export const DEFAULT_OUTBOX_FROM = 'Kumpas <no-reply@agova.localhost>';

// docker compose passes `${VAR:-}` as an empty string; treat that as "not set".
const emptyAsUnset = (value: unknown) => (value === '' ? undefined : value);

/** The value `.env.example` ships with. It is public, so it must never sign real cookies (ADR-0009, M3). */
export const PLACEHOLDER_AUTH_SECRET = 'replace-with-at-least-32-random-characters';

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z
    .string()
    .refine((value) => /^postgres(ql)?:\/\//.test(value), 'Must be a postgresql:// connection URL'),
  CORS_ALLOWED_ORIGINS: z
    .string()
    .transform((value) => value.split(',').filter((entry) => entry.trim() !== ''))
    .pipe(z.array(origin).min(1, 'At least one origin is required')),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, 'Must be at least 32 characters')
    .refine(
      // Also catches quoted or slightly edited copies of the placeholder.
      (value) => !value.toLowerCase().includes('replace-with'),
      'Replace the .env.example placeholder, e.g. with the output of: openssl rand -hex 32',
    ),
  // Public origin of the web app; the browser reaches /api/auth through it (ADR-0009).
  BETTER_AUTH_URL: origin,
  // Email (ADR-0010). Production must send through Resend; elsewhere the default writes
  // messages to a local outbox folder.
  EMAIL_TRANSPORT: z.preprocess(emptyAsUnset, z.enum(['resend', 'outbox']).optional()),
  EMAIL_FROM: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .trim()
      .regex(SENDER, 'Must look like: Kumpas <no-reply@mail.example.com>')
      .optional(),
  ),
  RESEND_API_KEY: z.preprocess(
    emptyAsUnset,
    z.string().trim().min(10, 'Must be a Resend API key').optional(),
  ),
  // Google sign-in (ADR-0011): enabled only when both are set.
  GOOGLE_CLIENT_ID: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .trim()
      .regex(/\.apps\.googleusercontent\.com$/, 'Must be a Google OAuth client ID')
      .optional(),
  ),
  GOOGLE_CLIENT_SECRET: z.preprocess(
    emptyAsUnset,
    z.string().trim().min(10, 'Must be a Google OAuth client secret').optional(),
  ),
  // Online payments (ADR-0005). Encrypts each business's gateway keys at rest; without it, no
  // gateway can be connected. Changing it means every owner reconnects.
  PAYMENT_KEYS_SECRET: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .min(32, 'Must be at least 32 characters')
      .refine(
        (value) => !value.toLowerCase().includes('replace-with'),
        'Replace the .env.example placeholder, e.g. with the output of: openssl rand -hex 32',
      )
      .optional(),
  ),
  // Public origin the gateway sends webhooks to; defaults to BETTER_AUTH_URL. Set it to a tunnel
  // to receive PayMongo test webhooks locally.
  WEBHOOK_BASE_URL: z.preprocess(emptyAsUnset, origin.optional()),
  // AGOVA's support contact, named in security emails (owner decision, 2026-12-08; ADR-0005).
  // Set both, or neither to leave the line out.
  SUPPORT_CONTACT_NAME: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[^\p{Cc}\p{Cf}\u2028\u2029]+$/u, 'Must be one line of plain text')
      .optional(),
  ),
  SUPPORT_CONTACT_EMAIL: z.preprocess(emptyAsUnset, z.email('Must be an email address').optional()),
  // Where the marketing site's "Request access" form is emailed. The web app shows the same
  // address as "Contact". Unset: the form can't send.
  CONTACT_EMAIL: z.preprocess(emptyAsUnset, z.email('Must be an email address').optional()),
  // PayMongo's API address, for tests and local stand-ins only; refused in production.
  PAYMONGO_API_URL: z.preprocess(emptyAsUnset, origin.optional()),
  // Images (ADR-0018). "r2" keeps them on Cloudflare R2; "memory" (the default outside
  // production, refused in production) keeps them until the API stops. Unset in production,
  // photo uploads are off.
  IMAGE_STORAGE: z.preprocess(emptyAsUnset, z.enum(['r2', 'memory']).optional()),
  // A folder to keep photos in instead of memory, so they outlast a restart. For staging on a
  // developer's computer; refused in production.
  IMAGE_DISK_DIR: z.preprocess(emptyAsUnset, z.string().trim().optional()),
  R2_ACCOUNT_ID: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .trim()
      .regex(/^[0-9a-f]{32}$/, 'Must be a Cloudflare account ID')
      .optional(),
  ),
  R2_ACCESS_KEY_ID: z.preprocess(
    emptyAsUnset,
    z.string().trim().min(16, 'Must be an R2 access key ID').optional(),
  ),
  R2_SECRET_ACCESS_KEY: z.preprocess(
    emptyAsUnset,
    z.string().trim().min(32, 'Must be an R2 secret access key').optional(),
  ),
  R2_BUCKET: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, 'Must be an R2 bucket name')
      .optional(),
  ),
  // The bucket's public origin, such as https://media.example.com: photos load from it.
  MEDIA_PUBLIC_URL: z.preprocess(emptyAsUnset, origin.optional()),
  // Error reporting to Sentry (PILOT_READINESS D3): off when unset. The DSN only lets a server
  // send events to the project; it reads nothing.
  SENTRY_DSN: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .trim()
      .regex(/^https:\/\/[^\s@/]+@[^\s/]+\/\d+$/, 'Must be a Sentry DSN (https://key@host/project)')
      .optional(),
  ),
  // Defaults to NODE_ENV. Staging, when there is one, sets "staging".
  SENTRY_ENVIRONMENT: z.preprocess(emptyAsUnset, z.string().trim().max(64).optional()),
  // The deployed commit: compose passes KUMPAS_TAG.
  SENTRY_RELEASE: z.preprocess(emptyAsUnset, z.string().trim().max(64).optional()),
  // Clears a removed photo from Cloudflare's cache (ADR-0018): the zone of MEDIA_PUBLIC_URL's
  // domain, and an API token that may only purge that zone's cache.
  CLOUDFLARE_ZONE_ID: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .trim()
      .regex(/^[0-9a-f]{32}$/, 'Must be a Cloudflare zone ID')
      .optional(),
  ),
  CLOUDFLARE_PURGE_TOKEN: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{32,}$/, 'Must be a Cloudflare API token')
      .optional(),
  ),
});

/** Where images are kept (ADR-0018); parseEnv has already checked the R2 settings are all set. */
export type ImageSettings =
  | { storage: 'off' }
  | { storage: 'memory'; publicUrl: string }
  | { storage: 'disk'; publicUrl: string; dir: string }
  | {
      storage: 'r2';
      accountId: string;
      accessKeyId: string;
      secretAccessKey: string;
      bucket: string;
      publicUrl: string;
      /** Clears removed photos from Cloudflare's cache; null outside production when unset. */
      purge: { zoneId: string; token: string } | null;
    };

/**
 * Photos in memory or on disk are served by the API itself under /api/media (localMediaRouter),
 * which the browser reaches through the web app's origin like the rest of the API (ADR-0009).
 */
export const LOCAL_MEDIA_PATH = '/api/media';

function imageSettings(env: z.infer<typeof baseSchema>): ImageSettings {
  const storage = env.IMAGE_STORAGE ?? (env.NODE_ENV === 'production' ? 'off' : 'memory');
  if (storage === 'memory') {
    const publicUrl = `${env.BETTER_AUTH_URL}${LOCAL_MEDIA_PATH}`;
    return env.IMAGE_DISK_DIR
      ? { storage: 'disk', publicUrl, dir: env.IMAGE_DISK_DIR }
      : { storage, publicUrl };
  }
  if (
    storage === 'r2' &&
    env.R2_ACCOUNT_ID &&
    env.R2_ACCESS_KEY_ID &&
    env.R2_SECRET_ACCESS_KEY &&
    env.R2_BUCKET &&
    env.MEDIA_PUBLIC_URL
  ) {
    return {
      storage,
      accountId: env.R2_ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_BUCKET,
      publicUrl: env.MEDIA_PUBLIC_URL,
      purge:
        env.CLOUDFLARE_ZONE_ID && env.CLOUDFLARE_PURGE_TOKEN
          ? { zoneId: env.CLOUDFLARE_ZONE_ID, token: env.CLOUDFLARE_PURGE_TOKEN }
          : null,
    };
  }
  return { storage: 'off' };
}

const envSchema = baseSchema
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.EMAIL_TRANSPORT !== 'resend') {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_TRANSPORT'],
        message: 'Must be "resend" in production',
      });
    }
    if ((env.EMAIL_TRANSPORT ?? 'outbox') === 'resend') {
      if (!env.RESEND_API_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['RESEND_API_KEY'],
          message: 'is required when EMAIL_TRANSPORT is "resend"',
        });
      }
      if (!env.EMAIL_FROM) {
        ctx.addIssue({
          code: 'custom',
          path: ['EMAIL_FROM'],
          message: 'is required when EMAIL_TRANSPORT is "resend"',
        });
      }
    }
    if (env.NODE_ENV === 'production' && env.PAYMONGO_API_URL !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMONGO_API_URL'],
        message: 'Must not be set in production',
      });
    }
    // PayMongo only delivers webhooks to public https addresses.
    if (
      env.NODE_ENV === 'production' &&
      env.PAYMENT_KEYS_SECRET !== undefined &&
      !(env.WEBHOOK_BASE_URL ?? env.BETTER_AUTH_URL).startsWith('https://')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['WEBHOOK_BASE_URL'],
        message: 'Must be an https:// origin in production when payments are on',
      });
    }
    if (Boolean(env.SUPPORT_CONTACT_NAME) !== Boolean(env.SUPPORT_CONTACT_EMAIL)) {
      ctx.addIssue({
        code: 'custom',
        path: [env.SUPPORT_CONTACT_NAME ? 'SUPPORT_CONTACT_EMAIL' : 'SUPPORT_CONTACT_NAME'],
        message: 'Set both SUPPORT_CONTACT_NAME and SUPPORT_CONTACT_EMAIL, or neither',
      });
    }
    if (env.NODE_ENV === 'production' && env.IMAGE_STORAGE === 'memory') {
      ctx.addIssue({
        code: 'custom',
        path: ['IMAGE_STORAGE'],
        message: 'Must not be "memory" in production',
      });
    }
    if (env.NODE_ENV === 'production' && env.IMAGE_DISK_DIR !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['IMAGE_DISK_DIR'],
        message: 'Must not be set in production',
      });
    }
    if (env.IMAGE_STORAGE === 'r2') {
      for (const name of [
        'R2_ACCOUNT_ID',
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
        'R2_BUCKET',
        'MEDIA_PUBLIC_URL',
      ] as const) {
        if (!env[name]) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'is required when IMAGE_STORAGE is "r2"',
          });
        }
      }
      // A removed photo must leave Cloudflare's cache too (owner decision, 2026-12-13): required in
      // production, both or neither elsewhere.
      if (env.NODE_ENV === 'production') {
        for (const name of ['CLOUDFLARE_ZONE_ID', 'CLOUDFLARE_PURGE_TOKEN'] as const) {
          if (!env[name]) {
            ctx.addIssue({
              code: 'custom',
              path: [name],
              message: 'is required in production when IMAGE_STORAGE is "r2"',
            });
          }
        }
      } else if (Boolean(env.CLOUDFLARE_ZONE_ID) !== Boolean(env.CLOUDFLARE_PURGE_TOKEN)) {
        ctx.addIssue({
          code: 'custom',
          path: [env.CLOUDFLARE_ZONE_ID ? 'CLOUDFLARE_PURGE_TOKEN' : 'CLOUDFLARE_ZONE_ID'],
          message: 'Set both CLOUDFLARE_ZONE_ID and CLOUDFLARE_PURGE_TOKEN, or neither',
        });
      }
      if (
        env.NODE_ENV === 'production' &&
        env.MEDIA_PUBLIC_URL !== undefined &&
        !env.MEDIA_PUBLIC_URL.startsWith('https://')
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['MEDIA_PUBLIC_URL'],
          message: 'Must be an https:// origin in production',
        });
      }
    }
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: [env.GOOGLE_CLIENT_ID ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'],
        message: 'Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
      });
    }
  })
  .transform((env) => ({
    ...env,
    EMAIL_TRANSPORT: env.EMAIL_TRANSPORT ?? ('outbox' as const),
    EMAIL_FROM: env.EMAIL_FROM ?? DEFAULT_OUTBOX_FROM,
    WEBHOOK_BASE_URL: env.WEBHOOK_BASE_URL ?? env.BETTER_AUTH_URL,
    images: imageSettings(env),
    google:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
        : undefined,
    support:
      env.SUPPORT_CONTACT_NAME && env.SUPPORT_CONTACT_EMAIL
        ? { name: env.SUPPORT_CONTACT_NAME, email: env.SUPPORT_CONTACT_EMAIL }
        : undefined,
  }));

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid API environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'EnvError';
  }
}

/**
 * Validates the API environment. Error messages name the variable and the rule that failed,
 * never the value, so secrets such as DATABASE_URL cannot leak into logs.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) {
    return result.data;
  }
  const problems = result.error.issues.map((issue) => {
    const name = String(issue.path[0] ?? 'environment');
    const detail = issue.code === 'invalid_type' ? 'is required' : issue.message;
    return `${name}: ${detail}`;
  });
  throw new EnvError(problems);
}
