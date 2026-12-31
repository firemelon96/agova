import type { Request, RequestHandler, Response } from 'express';
import { sendError } from './errors';

const GUEST_ORIGIN = 'ownDomainOrigin';

/** The business's own domain a guest's write came from, checked above; null for Kumpas's. */
export function ownDomainOrigin(res: Response): string | null {
  const origin: unknown = res.locals[GUEST_ORIGIN];
  return typeof origin === 'string' ? origin : null;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses cross-site state-changing requests (CSRF), the same way Better Auth guards
 * /api/auth (ADR-0009, review M4).
 *
 * - GET, HEAD and OPTIONS are not checked. They must never change business state. (A GET may
 *   extend the caller's own session, which Better Auth does once a day: review L2.)
 * - Any other method with an `Origin` header must come from a trusted origin. `Origin: null`
 *   is refused.
 * - Without `Origin`, the request is refused if it carries a cookie or the browser marks it
 *   `Sec-Fetch-Site: cross-site`. Browsers always send `Origin` on these methods, so a
 *   request without it is a non-browser client. Server-side callers that forward the user's
 *   cookie must send `Origin` set to the web app's origin.
 * - `isGuestWrite` may allow one more: a business's guest pages on its own domain (ADR-0017
 *   decision 8). It is asked only about an origin that is not trusted.
 */
export function requireTrustedOrigin(
  trustedOrigins: readonly string[],
  isGuestWrite: (req: Request, origin: string) => Promise<boolean> = () => Promise.resolve(false),
): RequestHandler {
  const trusted = new Set(trustedOrigins);
  return async (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const { origin, cookie } = req.headers;
    const allowed =
      origin !== undefined
        ? trusted.has(origin)
        : !cookie && req.headers['sec-fetch-site'] !== 'cross-site';
    if (allowed) {
      next();
      return;
    }
    if (origin !== undefined && (await isGuestWrite(req, origin))) {
      res.locals[GUEST_ORIGIN] = origin;
      next();
      return;
    }
    // The request log line already records the headers (cookies redacted).
    req.log.warn('Refused a cross-site write request');
    sendError(res, 403, 'FORBIDDEN', 'Cross-site requests are not allowed');
  };
}
