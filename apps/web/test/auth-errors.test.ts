import { describe, expect, it } from 'vitest';
import {
  authErrorMessage,
  EMAIL_NOT_VERIFIED,
  GENERIC_ERROR,
  GOOGLE_CANCELLED,
  GOOGLE_FAILED,
  GOOGLE_NO_ACCOUNT,
  GOOGLE_NOT_LINKED,
  INVALID_LINK,
  oauthErrorMessage,
  RATE_LIMITED,
} from '../src/lib/auth-errors';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('authErrorMessage', () => {
  it('explains rate limiting', async () => {
    expect(await authErrorMessage(json(429, { message: 'Too many requests.' }))).toBe(RATE_LIMITED);
  });

  it('explains an invalid or expired reset link', async () => {
    expect(await authErrorMessage(json(400, { code: 'INVALID_TOKEN', message: 'x' }))).toBe(
      INVALID_LINK,
    );
  });

  it('explains an unverified email', async () => {
    expect(
      await authErrorMessage(
        json(403, { code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified' }),
      ),
    ).toBe(EMAIL_NOT_VERIFIED);
  });

  it("uses Better Auth's message otherwise", async () => {
    expect(await authErrorMessage(json(400, { code: 'X', message: 'Invalid password' }))).toBe(
      'Invalid password',
    );
  });

  it('falls back to a generic message for unexpected bodies', async () => {
    expect(await authErrorMessage(new Response('not json', { status: 500 }))).toBe(GENERIC_ERROR);
    expect(await authErrorMessage(json(500, { message: '' }))).toBe(GENERIC_ERROR);
  });
});

describe('oauthErrorMessage', () => {
  it('explains the Google sign-in errors users can act on', () => {
    expect(oauthErrorMessage('signup_disabled')).toBe(GOOGLE_NO_ACCOUNT);
    expect(oauthErrorMessage('account_not_linked')).toBe(GOOGLE_NOT_LINKED);
    expect(oauthErrorMessage('access_denied')).toBe(GOOGLE_CANCELLED);
  });

  it('never repeats an unknown code from the URL', () => {
    const code = '<script>alert(1)</script>';
    expect(oauthErrorMessage(code)).toBe(GOOGLE_FAILED);
    expect(oauthErrorMessage('state_mismatch')).toBe(GOOGLE_FAILED);
    expect(oauthErrorMessage('invalid_code')).toBe(GOOGLE_FAILED);
  });
});
