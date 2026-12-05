import { NextResponse, type NextRequest } from 'next/server';
import { parseServerEnv } from './env';

/**
 * Same-origin API access (ADR-0009): the browser calls /api/auth/* and /api/v1/* on the web
 * origin, and Next.js proxies them to the API. The session cookie therefore stays first-party
 * and host-only, and the browser never makes credentialed cross-origin requests.
 *
 * Runs per request (Node.js runtime), so API_INTERNAL_URL is read at runtime, not baked in at
 * build time as next.config rewrites would be.
 */
export function proxy(request: NextRequest): NextResponse {
  const { API_INTERNAL_URL } = parseServerEnv(process.env);
  const target = new URL(`${request.nextUrl.pathname}${request.nextUrl.search}`, API_INTERNAL_URL);
  return NextResponse.rewrite(target);
}

export const config = {
  matcher: ['/api/auth/:path*', '/api/v1/:path*'],
};
