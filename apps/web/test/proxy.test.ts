import {
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
  unstable_getResponseFromNextConfig,
} from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../next.config';
import { config, proxy } from '../src/proxy';

const ORIGIN = 'http://localhost:3000';
const API = 'http://api.internal:4000';

beforeEach(() => {
  vi.stubEnv('API_INTERNAL_URL', API);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** The Content Security Policy Next.js will see on the request it renders. */
function requestPolicy(response: Response): string | null {
  return response.headers.get('x-middleware-request-content-security-policy');
}

describe('matcher', () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });

  it('runs for pages, the API and paths that only look like build assets', () => {
    for (const url of ['/', '/sign-in', '/o/x/members', '/api/v1/me', '/api/auth/sign-out']) {
      expect(matches(url), url).toBe(true);
    }
    for (const url of ['/favicon.ico.x', '/_next/staticfoo', '/_next/image-x', '/favicon-ico']) {
      expect(matches(url), url).toBe(true);
    }
  });

  it('skips build assets', () => {
    for (const url of ['/_next/static/chunks/app.js', '/_next/image', '/favicon.ico']) {
      expect(matches(url), url).toBe(false);
    }
  });
});

describe('proxy', () => {
  it('sends a page the same policy on the request and the response', async () => {
    const response = await proxy(new NextRequest(`${ORIGIN}/sign-in`));
    const policy = response.headers.get('content-security-policy') ?? '';
    expect(policy).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(requestPolicy(response)).toBe(policy);
  });

  it('replaces a policy the browser sent', async () => {
    const forged = "script-src 'self' 'nonce-attacker'";
    const response = await proxy(
      new NextRequest(`${ORIGIN}/sign-in`, { headers: { 'content-security-policy': forged } }),
    );
    expect(requestPolicy(response)).not.toContain('nonce-attacker');
    expect(response.headers.get('content-security-policy')).not.toContain('nonce-attacker');
  });

  it('uses a new nonce for every request', async () => {
    const a = await proxy(new NextRequest(`${ORIGIN}/`));
    const b = await proxy(new NextRequest(`${ORIGIN}/`));
    expect(a.headers.get('content-security-policy')).not.toBe(
      b.headers.get('content-security-policy'),
    );
  });

  it('passes /api/* to the API, with the query, and without a page policy', async () => {
    const response = await proxy(new NextRequest(`${ORIGIN}/api/v1/me?x=1`));
    expect(isRewrite(response)).toBe(true);
    expect(getRewrittenUrl(response)).toBe(`${API}/api/v1/me?x=1`);
    expect(response.headers.get('content-security-policy')).toBeNull();
  });

  it('lets only the widget’s pages be framed (ADR-0006)', async () => {
    const embed = await proxy(new NextRequest(`${ORIGIN}/embed/b/x/services/y`));
    expect(embed.headers.get('content-security-policy')).toContain('frame-ancestors *');
    for (const url of ['/b/x/services/y', '/o/x', '/sign-in', '/embedded']) {
      const response = await proxy(new NextRequest(`${ORIGIN}${url}`));
      expect(response.headers.get('content-security-policy'), url).toContain(
        "frame-ancestors 'none'",
      );
    }
  });

  it('does not ask the API about sessions on public pages', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await proxy(
      new NextRequest(`${ORIGIN}/sign-in`, {
        headers: { cookie: 'better-auth.session_token=abc.def' },
      }),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('next.config headers', () => {
  const headersFor = async (url: string) =>
    (await unstable_getResponseFromNextConfig({ url: `${ORIGIN}${url}`, nextConfig })).headers;

  it('sets the security headers on pages', async () => {
    const headers = await headersFor('/sign-in');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(headers.get('permissions-policy')).toContain('camera=()');
    expect((await headersFor('/')).get('x-frame-options')).toBe('DENY');
  });

  it('sends X-Frame-Options everywhere but the widget’s pages', async () => {
    const embed = await headersFor('/embed/b/x/services/y');
    expect(embed.get('x-frame-options')).toBeNull();
    expect(embed.get('x-content-type-options')).toBe('nosniff');
    for (const url of ['/b/x/services/y', '/o/x', '/embedded', '/embed.js', '/embed/o/x']) {
      expect((await headersFor(url)).get('x-frame-options'), url).toBe('DENY');
    }
  });

  it('lets only guests’ pages open from a website builder’s restricted frame', async () => {
    for (const url of ['/b/x', '/b/x/bookings/ABCD2345', '/embed/b/x/services/y']) {
      const headers = await headersFor(url);
      expect(headers.get('cross-origin-opener-policy'), url).toBe('unsafe-none');
    }
    for (const url of ['/o/x', '/account', '/sign-in', '/reset-password', '/embed/o/x', '/bx']) {
      const headers = await headersFor(url);
      expect(headers.get('cross-origin-opener-policy'), url).toBe('same-origin');
    }
  });

  it('keeps the widget’s booking link out of referrers', async () => {
    expect((await headersFor('/embed/b/x/bookings/ABCD2345')).get('referrer-policy')).toBe(
      'no-referrer',
    );
  });

  it('keeps no-referrer on the reset page', async () => {
    expect((await headersFor('/reset-password')).get('referrer-policy')).toBe('no-referrer');
  });

  it('leaves /api/* to the API’s own headers', async () => {
    const headers = await headersFor('/api/v1/me');
    expect(headers.get('x-frame-options')).toBeNull();
    expect(headers.get('referrer-policy')).toBeNull();
  });
});
