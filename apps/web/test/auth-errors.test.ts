import { describe, expect, it } from 'vitest';
import {
  authErrorMessage,
  EMAIL_NOT_VERIFIED,
  GENERIC_ERROR,
  GOOGLE_CANCELLED,
  GOOGLE_FAILED,
  GOOGLE_NO_ACCOUNT,
  GOOGLE_CONNECT_CANCELLED,
  GOOGLE_CONNECT_FAILED,
  GOOGLE_CONNECT_REFUSED,
  GOOGLE_DIFFERENT_EMAIL,
  GOOGLE_LINKED_ELSEWHERE,
  GOOGLE_NOT_LINKED,
  INVALID_LINK,
  LAST_SIGN_IN_METHOD,
  linkErrorMessage,
  oauthErrorMessage,
  RATE_LIMITED,
  SESSION_NOT_FRESH,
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

  it('explains why Google cannot be disconnected', async () => {
    expect(await authErrorMessage(json(403, { code: 'SESSION_NOT_FRESH', message: 'x' }))).toBe(
      SESSION_NOT_FRESH,
    );
    expect(
      await authErrorMessage(json(400, { code: 'FAILED_TO_UNLINK_LAST_ACCOUNT', message: 'x' })),
    ).toBe(LAST_SIGN_IN_METHOD);
    for (const code of ['ACCOUNT_NOT_FOUND', 'LINKING_NOT_ALLOWED']) {
      expect(await authErrorMessage(json(400, { code, message: 'Internal wording' }))).toBe(
        GENERIC_ERROR,
      );
    }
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

describe('linkErrorMessage', () => {
  it('explains the connect errors users can act on', () => {
    expect(linkErrorMessage('email_does_not_match')).toBe(GOOGLE_DIFFERENT_EMAIL);
    expect(linkErrorMessage('account_already_linked_to_different_user')).toBe(
      GOOGLE_LINKED_ELSEWHERE,
    );
    expect(linkErrorMessage('unable_to_link_account')).toBe(GOOGLE_CONNECT_REFUSED);
    expect(linkErrorMessage('access_denied')).toBe(GOOGLE_CONNECT_CANCELLED);
  });

  it('never repeats an unknown code from the URL', () => {
    expect(linkErrorMessage('<img src=x>')).toBe(GOOGLE_CONNECT_FAILED);
    expect(linkErrorMessage('state_mismatch')).toBe(GOOGLE_CONNECT_FAILED);
  });
});
