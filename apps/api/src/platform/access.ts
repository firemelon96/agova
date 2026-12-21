import type { RequestHandler } from 'express';
import { getSession } from '../auth/session';
import { sendError } from '../errors';
import { isRecentSignIn } from '../organizations/recent-sign-in';

/** The account fields the operator check reads, as Better Auth's session gives them. */
export interface OperatorCandidate {
  email: string;
  emailVerified: boolean;
}

/**
 * Whether this account is a platform operator (ADR-0019): its email is in OPERATOR_EMAILS
 * (`operatorEmails`, already lower-cased by parseEnv) and verified. An empty list means nobody.
 */
export function isOperator(user: OperatorCandidate, operatorEmails: readonly string[]): boolean {
  return user.emailVerified && operatorEmails.includes(user.email.toLowerCase());
}

/**
 * Lets only platform operators through (ADR-0019). Mount after requireSession, before any
 * route that reads across businesses. Anyone else gets the same 404 as an unknown route, so the
 * dashboard's existence isn't revealed. An operator whose sign-in is older than
 * RECENT_SIGN_IN_SECONDS gets 403 REAUTH_REQUIRED; that is checked second, so only operators
 * ever see it.
 */
export function requireOperator(operatorEmails: readonly string[]): RequestHandler {
  return (_req, res, next) => {
    // Throws when mounted without requireSession: the error handler answers 500, never the data.
    const { user, session } = getSession(res);
    if (!isOperator(user, operatorEmails)) {
      sendError(res, 404, 'NOT_FOUND', 'Route not found');
      return;
    }
    if (!isRecentSignIn(session.createdAt)) {
      sendError(
        res,
        403,
        'REAUTH_REQUIRED',
        'For your security, sign in again to open the Kumpas dashboard.',
      );
      return;
    }
    next();
  };
}
