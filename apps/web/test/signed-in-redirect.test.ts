import { describe, expect, it } from 'vitest';
import { signedInRedirect } from '../src/lib/signed-in-redirect';

describe('signedInRedirect', () => {
  it('sends a signed-in visitor of the sign-in page to /start', () => {
    expect(signedInRedirect('sign-in', 'signed-in')).toBe('/start');
    expect(signedInRedirect('sign-in', 'signed-in', { verified: '1' })).toBe('/start');
  });

  it('keeps the sign-in page for a fresh sign-in (reauth=1)', () => {
    expect(signedInRedirect('sign-in', 'signed-in', { reauth: '1' })).toBeNull();
    expect(signedInRedirect('sign-in', 'signed-in', { reauth: ['1', '1'] })).toBe('/start');
  });

  it('sends a signed-in visitor of forgot-password to the account page', () => {
    expect(signedInRedirect('forgot-password', 'signed-in')).toBe('/account');
  });

  it.each(['signed-out', 'unavailable'] as const)('shows the page when %s', (state) => {
    expect(signedInRedirect('sign-in', state)).toBeNull();
    expect(signedInRedirect('forgot-password', state)).toBeNull();
  });
});
