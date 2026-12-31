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

export function contentSecurityPolicy({
  nonce,
  dev,
  frameable = false,
  mediaOrigin,
}: {
  nonce: string;
  dev: boolean;
  /** Where photos and videos are served from, when not this origin (ADR-0018). */
  mediaOrigin?: string | undefined;
  /** The booking widget's pages, which any site may frame (ADR-0006 decision 4). */
  frameable?: boolean;
}): string {
  const directives = [
    "default-src 'self'",
    // React needs eval only in development, for error stacks (Next.js CSP guide).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${mediaOrigin ? ` ${mediaOrigin}` : ''}`,
    // Highlight videos (ADR-0018 decision 9), and the owner's own copy while choosing a frame.
    `media-src 'self' blob:${mediaOrigin ? ` ${mediaOrigin}` : ''}`,
    // next/font serves the fonts from this origin.
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    // Next.js uses no <base> element; refuse any injected one.
    "base-uri 'none'",
    "form-action 'self'",
    // Only the widget's pages may be framed; pages with a session never (clickjacking).
    frameable ? 'frame-ancestors *' : "frame-ancestors 'none'",
  ];
  return directives.join('; ');
}

/**
 * The booking widget's pages (ADR-0006): framed by businesses' sites. They hold no session and
 * need no cookies. Only /embed/b/ is framable: never put a page with a session under it.
 */
export function isEmbedPage(pathname: string): boolean {
  return pathname.startsWith('/embed/b/');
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
