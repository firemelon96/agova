import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_OUTBOX_FROM, EnvError, parseEnv, PLACEHOLDER_AUTH_SECRET } from '../../src/env';

const SECRET_URL = 'postgresql://agova:super-secret-password@localhost:5432/agova';

const AUTH_SECRET = 'a-very-long-auth-secret-value-0123456789';

const valid = {
  DATABASE_URL: SECRET_URL,
  CORS_ALLOWED_ORIGINS: 'http://localhost:3000, https://app.example.com',
  BETTER_AUTH_SECRET: AUTH_SECRET,
  BETTER_AUTH_URL: 'http://localhost:3000',
};

function problemsFor(source: Record<string, string | undefined>): string[] {
  try {
    parseEnv(source);
  } catch (err) {
    if (err instanceof EnvError) return err.problems;
    throw err;
  }
  throw new Error('Expected parseEnv to throw');
}

describe('parseEnv', () => {
  it('accepts a valid environment and applies defaults', () => {
    const env = parseEnv(valid);
    expect(env).toEqual({
      NODE_ENV: 'development',
      API_HOST: '127.0.0.1',
      API_PORT: 4000,
      DATABASE_URL: SECRET_URL,
      CORS_ALLOWED_ORIGINS: ['http://localhost:3000', 'https://app.example.com'],
      LOG_LEVEL: 'info',
      BETTER_AUTH_SECRET: AUTH_SECRET,
      BETTER_AUTH_URL: 'http://localhost:3000',
      EMAIL_TRANSPORT: 'outbox',
      EMAIL_FROM: DEFAULT_OUTBOX_FROM,
      WEBHOOK_BASE_URL: 'http://localhost:3000',
      operatorEmails: [],
      images: { storage: 'memory', publicUrl: 'http://localhost:3000/api/media' },
    });
  });

  describe('platform operators (ADR-0019)', () => {
    it('reads a comma-separated list, trimmed and lower-cased', () => {
      const env = parseEnv({
        ...valid,
        OPERATOR_EMAILS: ' Owner@Kumpas.Example, ops@kumpas.example ,',
      });
      expect(env.operatorEmails).toEqual(['owner@kumpas.example', 'ops@kumpas.example']);
    });

    it.each(['', ' , '])('means nobody when empty (%j)', (value) => {
      expect(parseEnv({ ...valid, OPERATOR_EMAILS: value }).operatorEmails).toEqual([]);
    });

    it.each(['owner', 'owner@kumpas.example; ops@kumpas.example', '*'])(
      'refuses %j without echoing it',
      (value) => {
        const problems = problemsFor({ ...valid, OPERATOR_EMAILS: value });
        expect(problems).toEqual([
          'OPERATOR_EMAILS: Must be a comma-separated list of email addresses',
        ]);
      },
    );
  });

  describe('images (ADR-0018)', () => {
    const PROD = {
      ...valid,
      NODE_ENV: 'production',
      EMAIL_TRANSPORT: 'resend',
      EMAIL_FROM: 'Kumpas <no-reply@mail.example.com>',
      RESEND_API_KEY: 're_example_key_0123456789',
    };
    const R2 = {
      IMAGE_STORAGE: 'r2',
      R2_ACCOUNT_ID: 'a'.repeat(32),
      R2_ACCESS_KEY_ID: 'access-key-id-0123456789',
      R2_SECRET_ACCESS_KEY: 'secret-access-key-0123456789abcdef-xyz',
      R2_BUCKET: 'kumpas-media',
      MEDIA_PUBLIC_URL: 'https://media.example.com',
    };
    const PURGE = {
      CLOUDFLARE_ZONE_ID: 'b'.repeat(32),
      CLOUDFLARE_PURGE_TOKEN: 'purge-token-0123456789abcdef-0123456789',
    };

    it('are kept in memory outside production, and off in production unless set', () => {
      expect(parseEnv(valid).images.storage).toBe('memory');
      expect(parseEnv(PROD).images).toEqual({ storage: 'off' });
    });

    it('refuse memory in production', () => {
      expect(problemsFor({ ...PROD, IMAGE_STORAGE: 'memory' })).toEqual([
        'IMAGE_STORAGE: Must not be "memory" in production',
      ]);
    });

    it('go to R2 with every R2 setting, and name each one missing without its value', () => {
      expect(parseEnv({ ...PROD, ...R2, ...PURGE }).images).toEqual({
        storage: 'r2',
        accountId: 'a'.repeat(32),
        accessKeyId: 'access-key-id-0123456789',
        secretAccessKey: 'secret-access-key-0123456789abcdef-xyz',
        bucket: 'kumpas-media',
        publicUrl: 'https://media.example.com',
        purge: { zoneId: 'b'.repeat(32), token: 'purge-token-0123456789abcdef-0123456789' },
      });
      const problems = problemsFor({ ...valid, IMAGE_STORAGE: 'r2' });
      expect(problems).toEqual([
        'R2_ACCOUNT_ID: is required when IMAGE_STORAGE is "r2"',
        'R2_ACCESS_KEY_ID: is required when IMAGE_STORAGE is "r2"',
        'R2_SECRET_ACCESS_KEY: is required when IMAGE_STORAGE is "r2"',
        'R2_BUCKET: is required when IMAGE_STORAGE is "r2"',
        'MEDIA_PUBLIC_URL: is required when IMAGE_STORAGE is "r2"',
      ]);
      const short = problemsFor({ ...valid, ...R2, R2_SECRET_ACCESS_KEY: 'too-short-secret' });
      expect(short).toEqual(['R2_SECRET_ACCESS_KEY: Must be an R2 secret access key']);
      expect(short.join('\n')).not.toContain('too-short-secret');
    });

    it('need an https media address in production', () => {
      expect(
        problemsFor({ ...PROD, ...R2, ...PURGE, MEDIA_PUBLIC_URL: 'http://media.example.com' }),
      ).toEqual(['MEDIA_PUBLIC_URL: Must be an https:// origin in production']);
    });

    it('clear removed photos from the cache: required in production, both or neither elsewhere', () => {
      expect(problemsFor({ ...PROD, ...R2 })).toEqual([
        'CLOUDFLARE_ZONE_ID: is required in production when IMAGE_STORAGE is "r2"',
        'CLOUDFLARE_PURGE_TOKEN: is required in production when IMAGE_STORAGE is "r2"',
      ]);
      const local = parseEnv({ ...valid, ...R2 }).images;
      expect(local.storage === 'r2' && local.purge).toBeNull();
      expect(problemsFor({ ...valid, ...R2, CLOUDFLARE_ZONE_ID: 'b'.repeat(32) })).toEqual([
        'CLOUDFLARE_PURGE_TOKEN: Set both CLOUDFLARE_ZONE_ID and CLOUDFLARE_PURGE_TOKEN, or neither',
      ]);
      const bad = problemsFor({
        ...valid,
        ...R2,
        ...PURGE,
        CLOUDFLARE_PURGE_TOKEN: 'short token!',
      });
      expect(bad).toEqual(['CLOUDFLARE_PURGE_TOKEN: Must be a Cloudflare API token']);
      expect(bad.join('\n')).not.toContain('short token!');
    });
  });

  describe('online payments (ADR-0005)', () => {
    const KEYS = 'k'.repeat(64);

    it('are off without PAYMENT_KEYS_SECRET, and on with one', () => {
      expect(parseEnv(valid).PAYMENT_KEYS_SECRET).toBeUndefined();
      expect(parseEnv({ ...valid, PAYMENT_KEYS_SECRET: '' }).PAYMENT_KEYS_SECRET).toBeUndefined();
      expect(parseEnv({ ...valid, PAYMENT_KEYS_SECRET: KEYS }).PAYMENT_KEYS_SECRET).toBe(KEYS);
    });

    it('refuse a short or placeholder key secret without echoing it', () => {
      const short = problemsFor({ ...valid, PAYMENT_KEYS_SECRET: 'short-payment-secret' });
      expect(short).toEqual(['PAYMENT_KEYS_SECRET: Must be at least 32 characters']);
      expect(short.join('\n')).not.toContain('short-payment-secret');
      expect(
        problemsFor({
          ...valid,
          PAYMENT_KEYS_SECRET: 'replace-with-at-least-32-random-characters',
        }),
      ).toEqual([
        'PAYMENT_KEYS_SECRET: Replace the .env.example placeholder, e.g. with the output of: openssl rand -hex 32',
      ]);
    });

    it('send webhooks to BETTER_AUTH_URL unless WEBHOOK_BASE_URL says otherwise', () => {
      expect(parseEnv(valid).WEBHOOK_BASE_URL).toBe('http://localhost:3000');
      expect(
        parseEnv({ ...valid, WEBHOOK_BASE_URL: 'https://tunnel.example.com' }).WEBHOOK_BASE_URL,
      ).toBe('https://tunnel.example.com');
      expect(
        problemsFor({ ...valid, WEBHOOK_BASE_URL: 'https://x.example.com/path' }),
      ).toHaveLength(1);
    });

    const prod = {
      ...valid,
      NODE_ENV: 'production',
      EMAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: 're_0123456789',
      EMAIL_FROM: 'Kumpas <no-reply@mail.example.com>',
    };

    it('need an https webhook address in production when they are on', () => {
      expect(parseEnv(prod).WEBHOOK_BASE_URL).toBe('http://localhost:3000');
      expect(problemsFor({ ...prod, PAYMENT_KEYS_SECRET: KEYS })).toEqual([
        'WEBHOOK_BASE_URL: Must be an https:// origin in production when payments are on',
      ]);
      expect(
        parseEnv({
          ...prod,
          PAYMENT_KEYS_SECRET: KEYS,
          WEBHOOK_BASE_URL: 'https://app.example.com',
        }).WEBHOOK_BASE_URL,
      ).toBe('https://app.example.com');
    });

    it('refuse a PayMongo stand-in address in production', () => {
      expect(
        parseEnv({ ...valid, PAYMONGO_API_URL: 'http://127.0.0.1:4999' }).PAYMONGO_API_URL,
      ).toBe('http://127.0.0.1:4999');
      expect(problemsFor({ ...prod, PAYMONGO_API_URL: 'http://127.0.0.1:4999' })).toEqual([
        'PAYMONGO_API_URL: Must not be set in production',
      ]);
    });
  });

  it('names missing required variables', () => {
    const problems = problemsFor({});
    expect(problems).toContain('DATABASE_URL: is required');
    expect(problems).toContain('CORS_ALLOWED_ORIGINS: is required');
    expect(problems).toContain('BETTER_AUTH_SECRET: is required');
    expect(problems).toContain('BETTER_AUTH_URL: is required');
  });

  it('rejects a short auth secret without echoing it', () => {
    const problems = problemsFor({ ...valid, BETTER_AUTH_SECRET: 'short-secret' });
    expect(problems).toEqual(['BETTER_AUTH_SECRET: Must be at least 32 characters']);
    expect(problems.join('\n')).not.toContain('short-secret');
  });

  it.each(['development', 'test', 'production'])(
    'rejects the .env.example placeholder secret in %s without echoing it',
    (NODE_ENV) => {
      const problems = problemsFor({
        ...valid,
        NODE_ENV,
        BETTER_AUTH_SECRET: PLACEHOLDER_AUTH_SECRET,
      });
      expect(problems).toContain(
        'BETTER_AUTH_SECRET: Replace the .env.example placeholder, e.g. with the output of: openssl rand -hex 32',
      );
      expect(problems.join('\n')).not.toContain(PLACEHOLDER_AUTH_SECRET);
    },
  );

  it.each([
    `"${PLACEHOLDER_AUTH_SECRET}"`,
    ` ${PLACEHOLDER_AUTH_SECRET} `,
    `${PLACEHOLDER_AUTH_SECRET}-2`,
    PLACEHOLDER_AUTH_SECRET.toUpperCase(),
  ])('rejects a variant of the placeholder secret: %s', (BETTER_AUTH_SECRET) => {
    expect(problemsFor({ ...valid, BETTER_AUTH_SECRET })[0]).toMatch(
      /^BETTER_AUTH_SECRET: Replace the \.env\.example placeholder/,
    );
  });

  it('keeps the placeholder in step with .env.example', () => {
    const example = readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8');
    expect(example).toContain(`BETTER_AUTH_SECRET=${PLACEHOLDER_AUTH_SECRET}\n`);
  });

  it('rejects an auth URL that is not a bare origin', () => {
    const problems = problemsFor({ ...valid, BETTER_AUTH_URL: 'http://localhost:3000/app' });
    expect(problems[0]).toMatch(/^BETTER_AUTH_URL:/);
  });

  it('rejects a non-PostgreSQL database URL without echoing the value', () => {
    const secret = 'mysql://root:another-secret@db/agova';
    const problems = problemsFor({ ...valid, DATABASE_URL: secret });
    expect(problems).toEqual(['DATABASE_URL: Must be a postgresql:// connection URL']);
    expect(problems.join('\n')).not.toContain('another-secret');
  });

  it.each(['*', 'http://localhost:3000/path', 'localhost:3000', ' , '])(
    'rejects CORS origin list %j',
    (value) => {
      const problems = problemsFor({ ...valid, CORS_ALLOWED_ORIGINS: value });
      expect(problems.every((p) => p.startsWith('CORS_ALLOWED_ORIGINS:'))).toBe(true);
    },
  );

  it('rejects an out-of-range port', () => {
    expect(problemsFor({ ...valid, API_PORT: '70000' })[0]).toMatch(/^API_PORT:/);
  });

  it('never includes values in the error message', () => {
    try {
      parseEnv({ ...valid, CORS_ALLOWED_ORIGINS: '*', LOG_LEVEL: 'loud' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      expect((err as Error).message).not.toContain('super-secret-password');
    }
  });

  describe('email settings', () => {
    const RESEND_KEY = 're_example_key_0123456789';
    const resend = {
      ...valid,
      EMAIL_TRANSPORT: 'resend',
      EMAIL_FROM: 'Kumpas <no-reply@mail.example.com>',
      RESEND_API_KEY: RESEND_KEY,
    };

    it('accepts the Resend transport with a key and sender', () => {
      const env = parseEnv(resend);
      expect(env.EMAIL_TRANSPORT).toBe('resend');
      expect(env.EMAIL_FROM).toBe('Kumpas <no-reply@mail.example.com>');
    });

    it('requires a key and sender for Resend', () => {
      expect(problemsFor({ ...valid, EMAIL_TRANSPORT: 'resend' })).toEqual([
        'RESEND_API_KEY: is required when EMAIL_TRANSPORT is "resend"',
        'EMAIL_FROM: is required when EMAIL_TRANSPORT is "resend"',
      ]);
    });

    it('refuses the outbox, or no transport, in production', () => {
      expect(problemsFor({ ...valid, NODE_ENV: 'production' })).toEqual([
        'EMAIL_TRANSPORT: Must be "resend" in production',
      ]);
      expect(problemsFor({ ...valid, NODE_ENV: 'production', EMAIL_TRANSPORT: 'outbox' })).toEqual([
        'EMAIL_TRANSPORT: Must be "resend" in production',
      ]);
      expect(parseEnv({ ...resend, NODE_ENV: 'production' }).EMAIL_TRANSPORT).toBe('resend');
    });

    it.each(['no-reply@mail.example.com', 'Kumpas <not-an-address>', 'Kumpas <a@b.c>\nBcc: x@y.z'])(
      'rejects the sender %j',
      (from) => {
        expect(problemsFor({ ...resend, EMAIL_FROM: from })).toEqual([
          'EMAIL_FROM: Must look like: Kumpas <no-reply@mail.example.com>',
        ]);
      },
    );

    it('treats empty values (as docker compose passes them) as not set', () => {
      expect(
        problemsFor({ ...valid, EMAIL_TRANSPORT: 'resend', EMAIL_FROM: '', RESEND_API_KEY: '' }),
      ).toEqual([
        'RESEND_API_KEY: is required when EMAIL_TRANSPORT is "resend"',
        'EMAIL_FROM: is required when EMAIL_TRANSPORT is "resend"',
      ]);
      expect(parseEnv({ ...valid, EMAIL_TRANSPORT: '', EMAIL_FROM: '' }).EMAIL_TRANSPORT).toBe(
        'outbox',
      );
    });

    it('never includes the API key in error messages', () => {
      const problems = problemsFor({ ...resend, EMAIL_TRANSPORT: 'smtp' });
      expect(problems.join('\n')).not.toContain(RESEND_KEY);
    });
  });
  describe('support contact settings (owner decision, 2026-12-08)', () => {
    it('is none when neither is set, and both when both are', () => {
      expect(parseEnv(valid).support).toBeUndefined();
      expect(
        parseEnv({
          ...valid,
          SUPPORT_CONTACT_NAME: ' Ana Support ',
          SUPPORT_CONTACT_EMAIL: 'help@example.test',
        }).support,
      ).toEqual({ name: 'Ana Support', email: 'help@example.test' });
    });

    it('refuses only one of the two, a bad address, and a name on several lines', () => {
      expect(problemsFor({ ...valid, SUPPORT_CONTACT_NAME: 'Ana' })).toEqual([
        'SUPPORT_CONTACT_EMAIL: Set both SUPPORT_CONTACT_NAME and SUPPORT_CONTACT_EMAIL, or neither',
      ]);
      expect(
        problemsFor({
          ...valid,
          SUPPORT_CONTACT_NAME: 'Ana',
          SUPPORT_CONTACT_EMAIL: 'not-an-email',
        }),
      ).toEqual(['SUPPORT_CONTACT_EMAIL: Must be an email address']);
      expect(
        problemsFor({
          ...valid,
          SUPPORT_CONTACT_NAME: 'Ana\nhttps://evil.example',
          SUPPORT_CONTACT_EMAIL: 'help@example.test',
        }),
      ).toEqual(['SUPPORT_CONTACT_NAME: Must be one line of plain text']);
    });
  });

  describe('Google sign-in settings', () => {
    const CLIENT_ID = '123-abc.apps.googleusercontent.com';
    const CLIENT_SECRET = 'GOCSPX-test-secret-value';

    it('is off when neither variable is set, or both are empty', () => {
      expect(parseEnv(valid).google).toBeUndefined();
      expect(
        parseEnv({ ...valid, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' }).google,
      ).toBeUndefined();
    });

    it('is on when both are set', () => {
      const env = parseEnv({
        ...valid,
        GOOGLE_CLIENT_ID: CLIENT_ID,
        GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
      });
      expect(env.google).toEqual({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
    });

    it('refuses only one of the two', () => {
      expect(problemsFor({ ...valid, GOOGLE_CLIENT_ID: CLIENT_ID })).toEqual([
        'GOOGLE_CLIENT_SECRET: Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
      ]);
      expect(problemsFor({ ...valid, GOOGLE_CLIENT_SECRET: CLIENT_SECRET })).toEqual([
        'GOOGLE_CLIENT_ID: Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
      ]);
    });

    it('rejects a client ID that is not a Google web client, without echoing values', () => {
      const problems = problemsFor({
        ...valid,
        GOOGLE_CLIENT_ID: 'not-a-google-id',
        GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
      });
      expect(problems).toEqual(['GOOGLE_CLIENT_ID: Must be a Google OAuth client ID']);
      expect(problems.join(' ')).not.toContain(CLIENT_SECRET);
    });
  });

  describe('Sentry', () => {
    it('is off by default and takes a DSN, environment and release', () => {
      expect(parseEnv({ ...valid, SENTRY_DSN: '' }).SENTRY_DSN).toBeUndefined();
      const env = parseEnv({
        ...valid,
        SENTRY_DSN: 'https://abc123@o42.ingest.de.sentry.io/7',
        SENTRY_ENVIRONMENT: 'staging',
        SENTRY_RELEASE: '6d67e10',
      });
      expect(env.SENTRY_DSN).toBe('https://abc123@o42.ingest.de.sentry.io/7');
      expect(env.SENTRY_ENVIRONMENT).toBe('staging');
      expect(env.SENTRY_RELEASE).toBe('6d67e10');
    });

    it('refuses something that is not a DSN, without echoing it', () => {
      const problems = problemsFor({ ...valid, SENTRY_DSN: 'http://abc123@sentry.io/7' });
      expect(problems).toEqual(['SENTRY_DSN: Must be a Sentry DSN (https://key@host/project)']);
    });
  });
});
