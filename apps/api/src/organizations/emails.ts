import { singleLine, type EmailMessage } from '@agova/notifications';
import type { AssignableRole } from '@agova/validation';

const ROLE_NAMES: Record<AssignableRole, string> = { ADMIN: 'an admin', STAFF: 'staff' };

/** Sent to someone with an AGOVA account when a member adds them to an organization (ADR-0012). */
export function memberAddedEmail(
  to: string,
  name: string,
  {
    organizationName,
    inviterName,
    role,
    url,
  }: {
    organizationName: string;
    inviterName: string;
    role: AssignableRole;
    url: string;
  },
): EmailMessage {
  // Names are user-supplied (a member can rename themselves): one line each.
  name = singleLine(name);
  organizationName = singleLine(organizationName);
  inviterName = singleLine(inviterName);
  return {
    to,
    subject: `You were added to ${organizationName} on AGOVA`,
    text: [
      `Hello ${name},`,
      '',
      `${inviterName} added you to ${organizationName} on AGOVA as ${ROLE_NAMES[role]}.`,
      '',
      'Sign in to open it:',
      url,
      '',
      `If you do not know ${organizationName} or ${inviterName}, you can leave the organization from its page, or ignore this email.`,
    ].join('\n'),
  };
}
