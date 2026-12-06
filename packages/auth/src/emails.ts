import { singleLine, type EmailMessage } from '@agova/notifications';

/** Lifetime of password-reset links, in seconds (ADR-0010). */
export const RESET_PASSWORD_TOKEN_TTL_SECONDS = 60 * 60;

/** Lifetime of invitation links, in seconds (ADR-0010: 72 hours, owner decision). */
export const INVITATION_TTL_SECONDS = 72 * 60 * 60;

/**
 * The invitation email. The link sets the user's first password through the reset flow. When
 * Google sign-in is enabled, it also says the invitee may sign in with Google instead (ADR-0011).
 * When a member invites someone to their organization, it names the organization and the inviter
 * (ADR-0012).
 */
export interface InvitationOrganization {
  /** The organization the invitee joins (ADR-0012). */
  name: string;
  /** The member who invited them. */
  inviterName: string;
}

export function invitationEmail(
  to: string,
  name: string,
  url: string,
  {
    googleSignInURL,
    organization,
  }: {
    googleSignInURL?: string | undefined;
    organization?: InvitationOrganization | undefined;
  } = {},
): EmailMessage {
  // Names are user-supplied: keep each on one line (no injected lines or links).
  name = singleLine(name);
  const org = organization && {
    name: singleLine(organization.name),
    inviterName: singleLine(organization.inviterName),
  };
  return {
    to,
    subject: org ? `Join ${org.name} on AGOVA` : "You're invited to AGOVA",
    text: [
      `Hello ${name},`,
      '',
      org
        ? `${org.inviterName} invited you to join ${org.name} on AGOVA with this email address (${to}).`
        : `You have been invited to AGOVA with this email address (${to}).`,
      '',
      'To set your password and sign in, open this link:',
      url,
      '',
      'The link expires in 72 hours and works only once.',
      ...(googleSignInURL
        ? [
            '',
            `If ${to} is a Google account, you can skip the password: choose "Continue with Google" on the sign-in page instead.`,
            googleSignInURL,
          ]
        : []),
      '',
      googleSignInURL
        ? 'If you were not expecting this invitation, ignore this email.'
        : 'If you were not expecting this invitation, ignore this email. No account access is possible without the link.',
    ].join('\n'),
  };
}

/** Lifetime of email-verification links, in seconds (ADR-0010). */
export const EMAIL_VERIFICATION_TTL_SECONDS = 60 * 60;

/**
 * The email-verification email. Better Auth sends it only after a sign-in with the correct
 * password, so it doubles as a warning if the user did not sign in.
 */
export function verificationEmail(to: string, url: string): EmailMessage {
  return {
    to,
    subject: 'Verify your AGOVA email',
    text: [
      'Confirm that this is your email address to finish signing in to AGOVA:',
      url,
      '',
      'The link expires in 1 hour. After verifying, sign in again.',
      '',
      'We sent this because someone signed in with your password. If that was not you, reset your password from the sign-in page.',
    ].join('\n'),
  };
}

/** The password-reset email. Plain text: the link is the only thing a reader needs. */
export function passwordResetEmail(to: string, url: string): EmailMessage {
  return {
    to,
    subject: 'Reset your AGOVA password',
    text: [
      'Someone asked to reset the password for your AGOVA account.',
      '',
      'To choose a new password, open this link:',
      url,
      '',
      'The link expires in 1 hour and works only once. Resetting your password signs you out on every device.',
      '',
      'If you did not ask for this, ignore this email. Your password stays the same.',
    ].join('\n'),
  };
}
