import type { Auth } from './index';

/** Sign-in methods the web app may offer, from the auth configuration itself (ADR-0011). */
export function enabledProviders(auth: Auth): { google: boolean } {
  return { google: Boolean(auth.options.socialProviders.google) };
}

/** The Google ID token claims that decide whether AGOVA trusts its email (ADR-0011). */
export interface GoogleEmailClaims {
  email?: string | undefined;
  /** A boolean in Google's tokens; Google's documentation example shows the string "true". */
  email_verified?: boolean | string | undefined;
  hd?: string | undefined;
}

/**
 * Whether Google is authoritative for this email, not just reporting that it was checked once:
 * a Gmail address, or a Google Workspace account (the `hd` claim). For other addresses Google
 * checks the email only when the Google account is created, so a recycled mailbox or a
 * re-registered domain could still carry `email_verified`. Linking then falls back to the
 * password or the invitation link (ADR-0011, owner decision after the slice 2 security review).
 */
export function isGoogleEmailTrusted({ email, email_verified, hd }: GoogleEmailClaims): boolean {
  if ((email_verified !== true && email_verified !== 'true') || !email) return false;
  const domain = email.toLowerCase().split('@').pop();
  return (
    domain === 'gmail.com' || domain === 'googlemail.com' || (typeof hd === 'string' && hd !== '')
  );
}
