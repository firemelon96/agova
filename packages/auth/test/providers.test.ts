import { describe, expect, it } from 'vitest';
import { isGoogleEmailTrusted } from '../src/providers';

describe('isGoogleEmailTrusted', () => {
  it('trusts verified Gmail addresses', () => {
    expect(isGoogleEmailTrusted({ email: 'ana@gmail.com', email_verified: true })).toBe(true);
    expect(isGoogleEmailTrusted({ email: 'Ana@GMAIL.com', email_verified: true })).toBe(true);
    expect(isGoogleEmailTrusted({ email: 'ana@googlemail.com', email_verified: true })).toBe(true);
  });

  it('accepts email_verified as the string "true", as in Google\'s documentation example', () => {
    expect(isGoogleEmailTrusted({ email: 'ana@gmail.com', email_verified: 'true' })).toBe(true);
    expect(isGoogleEmailTrusted({ email: 'ana@gmail.com', email_verified: 'false' })).toBe(false);
  });

  it('trusts verified Google Workspace accounts', () => {
    expect(
      isGoogleEmailTrusted({ email: 'ana@resort.ph', email_verified: true, hd: 'resort.ph' }),
    ).toBe(true);
  });

  it('does not trust other addresses, even when Google reports them verified', () => {
    expect(isGoogleEmailTrusted({ email: 'ana@yahoo.com', email_verified: true })).toBe(false);
    expect(isGoogleEmailTrusted({ email: 'ana@resort.ph', email_verified: true, hd: '' })).toBe(
      false,
    );
    expect(isGoogleEmailTrusted({ email: 'ana@gmail.com.evil.test', email_verified: true })).toBe(
      false,
    );
  });

  it('never trusts an unverified or missing email', () => {
    expect(isGoogleEmailTrusted({ email: 'ana@gmail.com', email_verified: false })).toBe(false);
    expect(isGoogleEmailTrusted({ email: 'ana@resort.ph', hd: 'resort.ph' })).toBe(false);
    expect(isGoogleEmailTrusted({ email_verified: true, hd: 'resort.ph' })).toBe(false);
  });
});
