export const GENERIC_ERROR = 'Something went wrong. Please try again.';
export const RATE_LIMITED = 'Too many attempts. Please wait a minute and try again.';
export const INVALID_LINK = 'This link is invalid or has expired. Request a new one.';
export const EMAIL_NOT_VERIFIED =
  'Verify your email to sign in. We sent a link to your inbox; it expires in 1 hour.';

/**
 * Turns a failed Better Auth response into a message for the user, without trusting the
 * response shape. Better Auth answers errors with `{ code, message }`, except for rate limiting.
 */
export async function authErrorMessage(res: Response): Promise<string> {
  if (res.status === 429) return RATE_LIMITED;
  try {
    const body: unknown = await res.json();
    if (typeof body === 'object' && body !== null) {
      if ('code' in body && body.code === 'INVALID_TOKEN') return INVALID_LINK;
      if ('code' in body && body.code === 'EMAIL_NOT_VERIFIED') return EMAIL_NOT_VERIFIED;
      if ('message' in body && typeof body.message === 'string' && body.message.length > 0) {
        return body.message;
      }
    }
  } catch {
    // Fall through to the generic message.
  }
  return GENERIC_ERROR;
}

export const GOOGLE_NO_ACCOUNT =
  'No AGOVA account uses this Google email. Ask your administrator for an invitation.';
export const GOOGLE_NOT_LINKED =
  'This Google account cannot sign in to that AGOVA account yet. Sign in with your password, or open your invitation link first.';
export const GOOGLE_CANCELLED = 'Google sign-in was cancelled.';
export const GOOGLE_FAILED = 'Google sign-in did not work. Please try again.';

/**
 * Turns the `error` code Better Auth adds to /sign-in after a failed Google sign-in into a
 * message (ADR-0011). Unknown codes get a generic message, so nothing from the URL is shown.
 */
export function oauthErrorMessage(code: string): string {
  switch (code) {
    case 'signup_disabled':
      return GOOGLE_NO_ACCOUNT;
    case 'account_not_linked':
    case 'unable_to_link_account':
    case 'email_not_verified':
      return GOOGLE_NOT_LINKED;
    case 'access_denied':
      return GOOGLE_CANCELLED;
    default:
      return GOOGLE_FAILED;
  }
}

/** Posts JSON to a same-origin auth route (proxied to the API, ADR-0009). */
export function postAuth(path: string, body: unknown): Promise<Response> {
  return fetch(`/api/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
