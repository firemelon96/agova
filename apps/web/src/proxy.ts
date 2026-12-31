import { NextResponse, type NextRequest } from 'next/server';
import { parseServerEnv } from './env';
import {
  contentSecurityPolicy,
  createNonce,
  isEmbedPage,
  isSignedInPage,
} from './lib/content-security-policy';
import {
  findBusinessDomain,
  isKumpasHost,
  OWN_DOMAIN_HEADER,
  requestAddress,
  routeOnDomain,
  type RequestAddress,
} from './lib/domain-routing';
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
  const { API_INTERNAL_URL, MEDIA_PUBLIC_URL, PUBLIC_ORIGIN } = parseServerEnv(process.env);
  const { pathname, search } = request.nextUrl;
  // A business's own domain (ADR-0017 decision 8) shows that business's guest pages only.
  const address = requestAddress(request);
  if (PUBLIC_ORIGIN && !isKumpasHost(address.host, PUBLIC_ORIGIN)) {
    return businessDomain(request, address, {
      apiBaseUrl: API_INTERNAL_URL,
      kumpasOrigin: PUBLIC_ORIGIN,
      mediaOrigin: MEDIA_PUBLIC_URL,
    });
  }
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
  // Only this file says a page is on a business's domain, never the browser.
  requestHeaders.delete(OWN_DOMAIN_HEADER);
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

/** Answers a request made to any host but Kumpas's own. Never refreshes or sets a session. */
async function businessDomain(
  request: NextRequest,
  address: RequestAddress,
  {
    apiBaseUrl,
    kumpasOrigin,
    mediaOrigin,
  }: { apiBaseUrl: string; kumpasOrigin: string; mediaOrigin: string | undefined },
): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const found = await findBusinessDomain(
    apiBaseUrl,
    address.host,
    request.headers.get('x-forwarded-for'),
  );
  if (found === 'unavailable') {
    return new NextResponse('This website is not available right now. Please try again shortly.', {
      status: 503,
      headers: { 'retry-after': '30' },
    });
  }
  const route = routeOnDomain(found, { address, pathname, search, kumpasOrigin });
  switch (route.kind) {
    case 'not-found':
      return new NextResponse('Not found', { status: 404 });
    case 'redirect':
      // Temporary: the owner can change the main address, and browsers keep a permanent one.
      return NextResponse.redirect(route.url, 307);
    case 'api':
      return NextResponse.rewrite(new URL(`${pathname}${search}`, apiBaseUrl));
    case 'asset':
      return NextResponse.next();
    case 'page': {
      const policy = contentSecurityPolicy({
        nonce: createNonce(),
        dev: process.env.NODE_ENV === 'development',
        mediaOrigin,
      });
      const requestHeaders = new Headers(request.headers);
      requestHeaders.set('content-security-policy', policy);
      requestHeaders.set(OWN_DOMAIN_HEADER, '1');
      const url = request.nextUrl.clone();
      url.pathname = route.pathname;
      const response = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
      response.headers.set('content-security-policy', policy);
      // next.config sets these by path, and here the path does not say what the page is.
      response.headers.set('cross-origin-opener-policy', 'unsafe-none');
      if (pathname.startsWith('/bookings/')) response.headers.set('referrer-policy', 'no-referrer');
      // A day, not a year: the business may take its domain elsewhere.
      if (process.env.NODE_ENV === 'production') {
        response.headers.set('strict-transport-security', 'max-age=86400');
      }
      return response;
    }
  }
}

export const config = {
  // Everything except build assets, which need no policy and no session check. Anchored, so a
  // path that only starts like one (such as /favicon.ico.x) still gets the policy.
  matcher: ['/((?!_next/static/|_next/image$|favicon\\.ico$).*)'],
};
