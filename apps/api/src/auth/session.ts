import type { Auth } from '@agova/auth';
import { fromNodeHeaders } from 'better-auth/node';
import type { RequestHandler, Response } from 'express';
import { sendError } from '../errors';

type SessionResult = NonNullable<Awaited<ReturnType<Auth['api']['getSession']>>>;

interface SessionLocals {
  session?: SessionResult;
}

/**
 * Verifies the Better Auth session on every request by looking it up in PostgreSQL
 * (ADR-0007, ADR-0009). Responds 401 UNAUTHENTICATED when there is no valid session.
 */
export function requireSession(auth: Auth): RequestHandler {
  return async (req, res, next) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required');
      return;
    }
    (res.locals as SessionLocals).session = session;
    next();
  };
}

/** The session set by requireSession. Only call this in handlers mounted after it. */
export function getSession(res: Response): SessionResult {
  const { session } = res.locals as SessionLocals;
  if (!session) {
    throw new Error('getSession called without requireSession');
  }
  return session;
}
