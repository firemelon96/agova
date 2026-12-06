import { NextResponse, type NextRequest } from 'next/server';
import { parseServerEnv } from './env';
import { refreshedSessionCookies, wantsSessionRefresh } from './lib/session-refresh';

/**
 * Same-origin API access (ADR-0009): the browser calls /api/auth/* and /api/v1/* on the web
 * origin, and Next.js proxies them to the API. The session cookie therefore stays first-party
 * and host-only, and the browser never makes credentialed cross-origin requests.
 *
 * Signed-in pages also get the refreshed session cookie, if the API sets one (review L2).
 *
 * Runs per request (Node.js runtime), so API_INTERNAL_URL is read at runtime, not baked in at
 * build time as next.config rewrites would be.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { API_INTERNAL_URL } = parseServerEnv(process.env);
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith('/api/')) {
    return NextResponse.rewrite(new URL(`${pathname}${search}`, API_INTERNAL_URL));
  }

  const response = NextResponse.next();
  if (wantsSessionRefresh(request.method, request.headers)) {
    const cookieHeader = request.headers.get('cookie') ?? '';
    for (const cookie of await refreshedSessionCookies(API_INTERNAL_URL, cookieHeader)) {
      response.headers.append('set-cookie', cookie);
    }
  }
  return response;
}

export const config = {
  // The pages that need a session: the account page and organization pages.
  matcher: ['/api/auth/:path*', '/api/v1/:path*', '/account', '/account/:path*', '/o/:path*'],
};
