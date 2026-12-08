import { describe, expect, it } from 'vitest';
import {
  hasSessionCookie,
  refreshedSessionCookies,
  wantsSessionRefresh,
} from '../src/lib/session-refresh';

const BASE = 'http://api.test';
const COOKIE = 'theme=dark; better-auth.session_token=abc.def';
const REFRESHED =
  'better-auth.session_token=abc.def; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax';

function apiReturning(setCookies: string[], status = 200): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(`${BASE}/api/v1/session`);
    expect(new Headers(init?.headers).get('cookie')).toBe(COOKIE);
    const headers = new Headers();
    for (const cookie of setCookies) headers.append('set-cookie', cookie);
    return Promise.resolve(new Response(null, { status: status === 200 ? 204 : status, headers }));
  };
}

describe('wantsSessionRefresh', () => {
  it('checks GET page requests that carry the session cookie', () => {
    expect(wantsSessionRefresh('GET', new Headers({ cookie: COOKIE }))).toBe(true);
    expect(
      wantsSessionRefresh('GET', new Headers({ cookie: '__Secure-better-auth.session_token=x' })),
    ).toBe(true);
  });

  it('includes link prefetches, which render the page on the server', () => {
    expect(
      wantsSessionRefresh(
        'GET',
        new Headers({ cookie: COOKIE, rsc: '1', 'next-router-prefetch': '1' }),
      ),
    ).toBe(true);
  });

  it('skips requests without a session and other methods', () => {
    expect(wantsSessionRefresh('GET', new Headers({ cookie: 'theme=dark' }))).toBe(false);
    expect(wantsSessionRefresh('GET', new Headers())).toBe(false);
    expect(wantsSessionRefresh('POST', new Headers({ cookie: COOKIE }))).toBe(false);
    expect(
      wantsSessionRefresh('GET', new Headers({ cookie: 'not-better-auth.session_token=x' })),
    ).toBe(false);
  });
});

describe('hasSessionCookie', () => {
  it('sees the session cookie, with or without the secure prefix', () => {
    expect(hasSessionCookie(COOKIE)).toBe(true);
    expect(hasSessionCookie('theme=dark; __Secure-better-auth.session_token=x')).toBe(true);
    expect(hasSessionCookie('not-better-auth.session_token=x')).toBe(false);
    expect(hasSessionCookie(null)).toBe(false);
  });
});

describe('refreshedSessionCookies', () => {
  it('returns the refreshed session cookie', async () => {
    expect(await refreshedSessionCookies(BASE, COOKIE, apiReturning([REFRESHED]))).toEqual([
      REFRESHED,
    ]);
  });

  it('passes on the deletion of an expired session', async () => {
    const expired = 'better-auth.session_token=; Max-Age=0; Path=/';
    expect(await refreshedSessionCookies(BASE, COOKIE, apiReturning([expired], 401))).toEqual([
      expired,
    ]);
  });

  it('passes on only Better Auth session cookies', async () => {
    const other = 'tracking=1; Path=/';
    expect(await refreshedSessionCookies(BASE, COOKIE, apiReturning([other, REFRESHED]))).toEqual([
      REFRESHED,
    ]);
  });

  it('returns nothing when there is nothing to refresh or the API fails', async () => {
    expect(await refreshedSessionCookies(BASE, COOKIE, apiReturning([]))).toEqual([]);
    const down: typeof fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    expect(await refreshedSessionCookies(BASE, COOKIE, down)).toEqual([]);
  });
});
