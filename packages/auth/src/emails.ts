import type { EmailMessage } from '@agova/notifications';

/** Lifetime of password-reset links, in seconds (ADR-0010). */
export const RESET_PASSWORD_TOKEN_TTL_SECONDS = 60 * 60;

/** Lifetime of invitation links, in seconds (ADR-0010: 72 hours, owner decision). */
export const INVITATION_TTL_SECONDS = 72 * 60 * 60;

/** The invitation email. The link sets the user's first password through the reset flow. */
export function invitationEmail(to: string, name: string, url: string): EmailMessage {
  return {
    to,
    subject: "You're invited to AGOVA",
    text: [
      `Hello ${name},`,
      '',
      `You have been invited to AGOVA with this email address (${to}).`,
      '',
      'To set your password and sign in, open this link:',
      url,
      '',
      'The link expires in 72 hours and works only once.',
      '',
      'If you were not expecting this invitation, ignore this email. No account access is possible without the link.',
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
