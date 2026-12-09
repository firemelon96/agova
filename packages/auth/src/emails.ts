import { composeEmail, singleLine, type EmailMessage } from '@agova/notifications';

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
  return composeEmail({
    to,
    subject: org ? `Join ${org.name} on Kumpas` : "You're invited to Kumpas",
    blocks: [
      { kind: 'paragraph', text: `Hello ${name},` },
      {
        kind: 'paragraph',
        text: org
          ? `${org.inviterName} invited you to join ${org.name} on Kumpas with this email address (${to}).`
          : `You have been invited to Kumpas with this email address (${to}).`,
      },
      {
        kind: 'link',
        intro: 'To set your password and sign in, open this link:',
        url,
        label: 'Set your password',
      },
      { kind: 'paragraph', text: 'The link expires in 72 hours and works only once.' },
      ...(googleSignInURL
        ? [
            {
              kind: 'link' as const,
              intro: `If ${to} is a Google account, you can skip the password: choose "Continue with Google" on the sign-in page instead.`,
              url: googleSignInURL,
              label: 'Open the sign-in page',
            },
          ]
        : []),
      {
        kind: 'paragraph',
        text: googleSignInURL
          ? 'If you were not expecting this invitation, ignore this email.'
          : 'If you were not expecting this invitation, ignore this email. No account access is possible without the link.',
      },
    ],
  });
}

/** Lifetime of email-verification links, in seconds (ADR-0010). */
export const EMAIL_VERIFICATION_TTL_SECONDS = 60 * 60;

/**
 * The email-verification email. Better Auth sends it only after a sign-in with the correct
 * password, so it doubles as a warning if the user did not sign in.
 */
export function verificationEmail(to: string, url: string): EmailMessage {
  return composeEmail({
    to,
    subject: 'Verify your Kumpas email',
    blocks: [
      {
        kind: 'link',
        intro: 'Confirm that this is your email address to finish signing in to Kumpas:',
        url,
        label: 'Verify email',
      },
      { kind: 'paragraph', text: 'The link expires in 1 hour. After verifying, sign in again.' },
      {
        kind: 'paragraph',
        text: 'We sent this because someone signed in with your password. If that was not you, reset your password from the sign-in page.',
      },
    ],
  });
}

/** The password-reset email. */
export function passwordResetEmail(to: string, url: string): EmailMessage {
  return composeEmail({
    to,
    subject: 'Reset your Kumpas password',
    blocks: [
      { kind: 'paragraph', text: 'Someone asked to reset the password for your Kumpas account.' },
      {
        kind: 'link',
        intro: 'To choose a new password, open this link:',
        url,
        label: 'Choose a new password',
      },
      {
        kind: 'paragraph',
        text: 'The link expires in 1 hour and works only once. Resetting your password signs you out on every device.',
      },
      {
        kind: 'paragraph',
        text: 'If you did not ask for this, ignore this email. Your password stays the same.',
      },
    ],
  });
}
