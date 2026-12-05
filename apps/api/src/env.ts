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

const envSchema = z.object({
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
  BETTER_AUTH_SECRET: z.string().min(32, 'Must be at least 32 characters'),
  // Public origin of the web app; the browser reaches /api/auth through it (ADR-0009).
  BETTER_AUTH_URL: origin,
});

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
