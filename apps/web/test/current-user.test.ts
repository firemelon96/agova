import { describe, expect, it } from 'vitest';
import { getCurrentUser } from '../src/lib/current-user';

const BASE = 'http://api.test';
const COOKIE = 'better-auth.session_token=abc.def';

function respondWith(status: number, body: unknown): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(`${BASE}/api/v1/me`);
    expect(new Headers(init?.headers).get('cookie')).toBe(COOKIE);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

describe('getCurrentUser', () => {
  it('is signed-out without calling the API when there is no cookie', async () => {
    const neverCalled: typeof fetch = () => Promise.reject(new Error('should not be called'));
    expect(await getCurrentUser(BASE, null, neverCalled)).toEqual({ state: 'signed-out' });
  });

  it('returns the user and their sign-in methods when the API accepts the session', async () => {
    const user = { id: 'u1', email: 'a@example.test', name: 'A' };
    const signInMethods = [
      { id: 'acc-g', provider: 'google' },
      { id: 'acc-p', provider: 'password' },
    ];
    expect(
      await getCurrentUser(
        BASE,
        COOKIE,
        respondWith(200, { user, signInMethods, isOperator: false }),
      ),
    ).toEqual({ state: 'signed-in', user, signInMethods, isOperator: false });
  });

  it('says whether the user is a platform operator (ADR-0019)', async () => {
    const user = { id: 'u1', email: 'a@example.test', name: 'A' };
    const body = { user, signInMethods: [], isOperator: true };
    expect(await getCurrentUser(BASE, COOKIE, respondWith(200, body))).toMatchObject({
      state: 'signed-in',
      isOperator: true,
    });
  });

  it('is signed-out when the API returns 401', async () => {
    const body = { error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } };
    expect(await getCurrentUser(BASE, COOKIE, respondWith(401, body))).toEqual({
      state: 'signed-out',
    });
  });

  it('is unavailable on server errors, contract mismatches, and network failures', async () => {
    expect((await getCurrentUser(BASE, COOKIE, respondWith(500, {}))).state).toBe('unavailable');
    expect((await getCurrentUser(BASE, COOKIE, respondWith(200, { user: {} }))).state).toBe(
      'unavailable',
    );
    const user = { id: 'u1', email: 'a@example.test', name: 'A' };
    const unknownMethod = {
      user,
      signInMethods: [{ id: 'x', provider: 'facebook' }],
      isOperator: false,
    };
    expect((await getCurrentUser(BASE, COOKIE, respondWith(200, unknownMethod))).state).toBe(
      'unavailable',
    );
    const failing: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    expect((await getCurrentUser(BASE, COOKIE, failing)).state).toBe('unavailable');
  });
});
