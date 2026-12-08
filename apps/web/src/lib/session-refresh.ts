/**
 * Sliding sessions (ADR-0009, review L2). Better Auth refreshes a session in use once a day, but
 * pages ask the API who is signed in from the web server, where a refreshed cookie cannot reach
 * the browser. So the proxy asks first, on the page request itself, and passes the cookie on.
 */

const TIMEOUT_MS = 3000;

/** The session cookie, with or without the `__Secure-` prefix Better Auth adds on https. */
const SESSION_COOKIE = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/;

/** Only Better Auth's own session cookies are passed on to the browser. */
const FORWARDED_COOKIE = /^(?:__Secure-)?better-auth\.session_(?:token|data)=/;

/**
 * Whether a page request should check for a refreshed session: a GET that carries the session
 * cookie. Link prefetches and client-side navigations included: they render the page on the
 * server, which would use up the day's refresh, and the browser does store cookies from them.
 */
export function wantsSessionRefresh(method: string, headers: Headers): boolean {
  if (method !== 'GET') return false;
  return hasSessionCookie(headers.get('cookie'));
}

/**
 * Whether a cookie header carries a session cookie. Not proof of a session (it may have ended):
 * only for choosing what to show, never for access, which the API decides.
 */
export function hasSessionCookie(cookieHeader: string | null): boolean {
  return SESSION_COOKIE.test(cookieHeader ?? '');
}

/**
 * Asks the API to verify the session and returns the session cookies it sets: a refreshed one
 * once a day, or one that deletes an expired session. Empty when there is nothing to pass on or
 * the API does not answer in time; the page then loads as usual.
 */
export async function refreshedSessionCookies(
  apiBaseUrl: string,
  cookieHeader: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  try {
    const response = await fetchImpl(`${apiBaseUrl}/api/v1/session`, {
      headers: { cookie: cookieHeader },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.headers.getSetCookie().filter((cookie) => FORWARDED_COOKIE.test(cookie));
  } catch {
    return [];
  }
}
