import { describe, expect, it } from 'vitest';
import { EnvError, parseEnv } from '../../src/env';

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
});
