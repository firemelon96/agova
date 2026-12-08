import { describe, expect, it } from 'vitest';
import {
  contentSecurityPolicy,
  createNonce,
  isSignedInPage,
} from '../src/lib/content-security-policy';

function directives(policy: string): Map<string, string> {
  return new Map(
    policy.split('; ').map((d) => {
      const [name = '', ...values] = d.split(' ');
      return [name, values.join(' ')];
    }),
  );
}

describe('contentSecurityPolicy', () => {
  it('allows scripts only from this origin with the nonce, and no eval in production', () => {
    const policy = directives(contentSecurityPolicy({ nonce: 'abc123', dev: false }));
    expect(policy.get('script-src')).toBe("'self' 'nonce-abc123' 'strict-dynamic'");
    expect(policy.get('default-src')).toBe("'self'");
    expect(policy.get('object-src')).toBe("'none'");
    expect(policy.get('frame-ancestors')).toBe("'none'");
    expect(policy.get('base-uri')).toBe("'none'");
    expect(policy.get('form-action')).toBe("'self'");
    expect(policy.get('connect-src')).toBe("'self'");
  });

  it('adds eval only in development, where React needs it', () => {
    const policy = directives(contentSecurityPolicy({ nonce: 'abc123', dev: true }));
    expect(policy.get('script-src')).toBe("'self' 'nonce-abc123' 'strict-dynamic' 'unsafe-eval'");
  });

  it('allows inline styles without a nonce, which would cancel unsafe-inline', () => {
    const policy = directives(contentSecurityPolicy({ nonce: 'abc123', dev: false }));
    expect(policy.get('style-src')).toBe("'self' 'unsafe-inline'");
  });
});

describe('createNonce', () => {
  it('is different every time and safe to put in a header', () => {
    const nonces = new Set(Array.from({ length: 50 }, () => createNonce()));
    expect(nonces.size).toBe(50);
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });
});

describe('isSignedInPage', () => {
  it('matches the account, start and organization pages only', () => {
    expect(isSignedInPage('/account')).toBe(true);
    expect(isSignedInPage('/account/settings')).toBe(true);
    expect(isSignedInPage('/start')).toBe(true);
    expect(isSignedInPage('/starting')).toBe(false);
    expect(isSignedInPage('/o/019a0000-0000-7000-8000-000000000001/members')).toBe(true);
    expect(isSignedInPage('/accounts')).toBe(false);
    expect(isSignedInPage('/sign-in')).toBe(false);
    expect(isSignedInPage('/')).toBe(false);
    expect(isSignedInPage('/org')).toBe(false);
  });
});
