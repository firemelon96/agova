/**
 * How recently the owner must have signed in for a sensitive change: transferring ownership
 * (ADR-0012), removing or demoting an admin (owner decision, 2026-12-08), and changing the
 * PayMongo account (ADR-0005).
 * Measured from Better Auth's `session.createdAt`, which only sign-in sets: refreshing a session
 * does not change it and `/update-session` cannot. Enabling Better Auth's session cookie cache,
 * session `additionalFields`, or a plugin that creates sessions would change that; re-check this
 * (and the test that tries to update it) in the same change.
 */
export const RECENT_SIGN_IN_SECONDS = 15 * 60;

/** Whether a session created at `signedInAt` is recent enough for a sensitive change. */
export function isRecentSignIn(signedInAt: Date): boolean {
  return Date.now() - signedInAt.getTime() <= RECENT_SIGN_IN_SECONDS * 1000;
}
