import type { EmailMessage } from '@agova/notifications';

/** Lifetime of password-reset links, in seconds (ADR-0010). */
export const RESET_PASSWORD_TOKEN_TTL_SECONDS = 60 * 60;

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
