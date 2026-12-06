import type { Auth } from '@agova/auth';
import { isAPIError } from 'better-auth/api';
import { fromNodeHeaders } from 'better-auth/node';
import type { IncomingHttpHeaders } from 'node:http';
import type { RequestHandler, Response } from 'express';
import { sendError } from '../errors';

type SessionResult = NonNullable<Awaited<ReturnType<Auth['api']['getSession']>>>;

/** Only Better Auth's own session cookies are passed on to the browser. */
const SESSION_COOKIE = /^(?:__Secure-)?better-auth\.session_(?:token|data)=/;

interface SessionLocals {
  session?: SessionResult;
}

/**
 * Verifies the Better Auth session on every request by looking it up in PostgreSQL
 * (ADR-0007, ADR-0009). Responds 401 UNAUTHENTICATED when there is no valid session.
 *
 * Better Auth refreshes a session in use once a day and returns a new cookie with the later
 * expiry; an expired session comes back with a cookie that deletes it. Both are passed on, so
 * the browser's cookie follows the database (review L2).
 */
export function requireSession(auth: Auth): RequestHandler {
  return async (req, res, next) => {
    // Responses for a signed-in user, which may carry the session cookie, are never cached.
    res.set('Cache-Control', 'private, no-store');
    let result: Awaited<ReturnType<typeof getSessionWithHeaders>>;
    try {
      result = await getSessionWithHeaders(auth, req.headers);
    } catch (err) {
      // The session was deleted while Better Auth refreshed it (signed out in another tab).
      if (isAPIError(err) && err.statusCode === 401) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required');
        return;
      }
      throw err;
    }
    const { headers, response: session } = result;
    for (const cookie of headers.getSetCookie()) {
      if (SESSION_COOKIE.test(cookie)) res.append('Set-Cookie', cookie);
    }
    if (!session) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required');
      return;
    }
    (res.locals as SessionLocals).session = session;
    next();
  };
}

function getSessionWithHeaders(auth: Auth, headers: IncomingHttpHeaders) {
  return auth.api.getSession({ headers: fromNodeHeaders(headers), returnHeaders: true });
}

/** The session set by requireSession. Only call this in handlers mounted after it. */
export function getSession(res: Response): SessionResult {
  const { session } = res.locals as SessionLocals;
  if (!session) {
    throw new Error('getSession called without requireSession');
  }
  return session;
}
