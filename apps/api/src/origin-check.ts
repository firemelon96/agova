import type { RequestHandler } from 'express';
import { sendError } from './errors';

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
 */
export function requireTrustedOrigin(trustedOrigins: readonly string[]): RequestHandler {
  const trusted = new Set(trustedOrigins);
  return (req, res, next) => {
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
    // The request log line already records the headers (cookies redacted).
    req.log.warn('Refused a cross-site write request');
    sendError(res, 403, 'FORBIDDEN', 'Cross-site requests are not allowed');
  };
}
