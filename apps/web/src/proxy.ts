import { NextResponse, type NextRequest } from 'next/server';
import { parseServerEnv } from './env';
import {
  contentSecurityPolicy,
  createNonce,
  isEmbedPage,
  isSignedInPage,
} from './lib/content-security-policy';
import { refreshedSessionCookies, wantsSessionRefresh } from './lib/session-refresh';

/**
 * Same-origin API access (ADR-0009): the browser calls /api/auth/* and /api/v1/* on the web
 * origin, and Next.js proxies them to the API. The session cookie therefore stays first-party
 * and host-only, and the browser never makes credentialed cross-origin requests.
 *
 * Pages get a Content Security Policy with a fresh nonce (review L3), and signed-in pages also
 * get the refreshed session cookie, if the API sets one (review L2).
 *
 * Runs per request (Node.js runtime), so API_INTERNAL_URL is read at runtime, not baked in at
 * build time as next.config rewrites would be.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { API_INTERNAL_URL, MEDIA_PUBLIC_URL } = parseServerEnv(process.env);
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith('/api/')) {
    return NextResponse.rewrite(new URL(`${pathname}${search}`, API_INTERNAL_URL));
  }

  // Next.js reads the nonce from the policy on the request and adds it to its scripts.
  const policy = contentSecurityPolicy({
    nonce: createNonce(),
    dev: process.env.NODE_ENV === 'development',
    frameable: isEmbedPage(pathname),
    mediaOrigin: MEDIA_PUBLIC_URL,
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('content-security-policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('content-security-policy', policy);

  if (isSignedInPage(pathname) && wantsSessionRefresh(request.method, request.headers)) {
    const cookieHeader = request.headers.get('cookie') ?? '';
    for (const cookie of await refreshedSessionCookies(API_INTERNAL_URL, cookieHeader)) {
      response.headers.append('set-cookie', cookie);
    }
  }
  return response;
}

export const config = {
  // Everything except build assets, which need no policy and no session check. Anchored, so a
  // path that only starts like one (such as /favicon.ico.x) still gets the policy.
  matcher: ['/((?!_next/static/|_next/image$|favicon\\.ico$).*)'],
};
