/**
 * The web app's Content Security Policy (ADR-0009, review L3). Scripts run only from AGOVA itself
 * and only with the per-request nonce, which Next.js adds to its own scripts when it finds the
 * policy on the request (Next.js CSP guide).
 *
 * Styles allow inline (owner decision): Radix dialogs lock page scrolling with an injected
 * `<style>` tag that carries no nonce. Inline styles cannot run code. The style rule must not
 * list the nonce, because browsers ignore 'unsafe-inline' when a nonce is present.
 */

/** A fresh, unguessable nonce for one request. */
export function createNonce(): string {
  return btoa(crypto.randomUUID());
}

export function contentSecurityPolicy({ nonce, dev }: { nonce: string; dev: boolean }): string {
  const directives = [
    "default-src 'self'",
    // React needs eval only in development, for error stacks (Next.js CSP guide).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    // next/font serves the fonts from this origin.
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    // Next.js uses no <base> element; refuse any injected one.
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return directives.join('; ');
}

/** Pages that need a session, where the proxy passes on a refreshed cookie (review L2). */
export function isSignedInPage(pathname: string): boolean {
  return (
    pathname === '/account' ||
    pathname.startsWith('/account/') ||
    pathname === '/start' ||
    pathname.startsWith('/o/')
  );
}
