import { composeEmail, singleLine, type EmailMessage } from '@agova/notifications';
import { PERSON_NAME_MAX_LENGTH, type AssignableRole } from '@agova/validation';
import { localWhen } from '../bookings/emails';
import { toLocal } from '../departures/local-time';

/**
 * Longest name, in characters, that goes into a member email: the same as the limit on names, so
 * this only shortens names saved before the limit or written around it.
 */
export const EMAIL_NAME_MAX_LENGTH = PERSON_NAME_MAX_LENGTH;

/**
 * A person's name, ready for an email: on one line, and short enough that a member cannot
 * use their own name to write a paragraph into someone else's email (people can rename
 * themselves, and Better Auth does not limit name length).
 */
export function emailName(value: string): string {
  const flat = singleLine(value);
  return flat.length > EMAIL_NAME_MAX_LENGTH
    ? `${flat.slice(0, EMAIL_NAME_MAX_LENGTH - 1).trimEnd()}…`
    : flat;
}

/**
 * Who people can reach at AGOVA about a security email (owner decision, 2026-12-08; ADR-0005).
 * From SUPPORT_CONTACT_NAME and SUPPORT_CONTACT_EMAIL; without them the line is left out.
 */
export interface SupportContact {
  name: string;
  email: string;
}

/** The support line of a security email, or nothing when no contact is set. */
export function supportLines(support: SupportContact | undefined): string[] {
  return support
    ? [`If you need help, contact Kumpas support: ${singleLine(support.name)} (${support.email}).`]
    : [];
}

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
  name = emailName(name);
  organizationName = singleLine(organizationName);
  inviterName = emailName(inviterName);
  return composeEmail({
    to,
    subject: `You were added to ${organizationName} on Kumpas`,
    blocks: [
      { kind: 'paragraph', text: `Hello ${name},` },
      {
        kind: 'paragraph',
        text: `${inviterName} added you to ${organizationName} on Kumpas as ${ROLE_NAMES[role]}.`,
      },
      { kind: 'link', intro: 'Sign in to open it:', url, label: 'Open the organization' },
      {
        kind: 'paragraph',
        text: `If you do not know ${organizationName} or ${inviterName}, you can leave the organization from its page, or ignore this email.`,
      },
    ],
  });
}

/** Sent to the member who has just become the owner (ADR-0012 step 3). */
export function ownershipReceivedEmail(
  to: string,
  name: string,
  {
    organizationName,
    previousOwnerName,
    url,
  }: { organizationName: string; previousOwnerName: string; url: string },
): EmailMessage {
  name = emailName(name);
  organizationName = singleLine(organizationName);
  previousOwnerName = emailName(previousOwnerName);
  return composeEmail({
    to,
    subject: `You are now the owner of ${organizationName} on Kumpas`,
    blocks: [
      { kind: 'paragraph', text: `Hello ${name},` },
      {
        kind: 'paragraph',
        text: `${previousOwnerName} made you the owner of ${organizationName} on Kumpas. ${previousOwnerName} is now an admin.`,
      },
      {
        kind: 'link',
        intro:
          'As the owner you manage admins, billing and the organization itself. Sign in to open it:',
        url,
        label: 'Open the organization',
      },
    ],
  });
}

/**
 * Sent to the former owner after a transfer, as a security notice: if their session was stolen,
 * this is how they find out (ADR-0012 step 3).
 */
export function ownershipTransferredEmail(
  to: string,
  name: string,
  {
    organizationName,
    newOwnerName,
    url,
    support,
  }: { organizationName: string; newOwnerName: string; url: string; support?: SupportContact },
): EmailMessage {
  name = emailName(name);
  organizationName = singleLine(organizationName);
  newOwnerName = emailName(newOwnerName);
  return composeEmail({
    to,
    subject: `You transferred ownership of ${organizationName} on Kumpas`,
    blocks: [
      { kind: 'paragraph', text: `Hello ${name},` },
      {
        kind: 'link',
        intro: `Ownership of ${organizationName} on Kumpas moved from you to ${newOwnerName}. You are now an admin.`,
        url,
        label: 'Open the organization',
      },
      {
        kind: 'paragraph',
        text: `If you did not do this, someone may be using your account. Reset your password from the sign-in page, which signs you out everywhere, and ask ${newOwnerName} to transfer ownership back.`,
      },
      ...supportLines(support).map((text) => ({ kind: 'paragraph' as const, text })),
    ],
  });
}

/**
 * Sent to an admin whom someone else removed or made staff (owner decision, 2026-12-08). Only the
 * owner can do either, so if the admin did not expect it, the owner's account may be in someone
 * else's hands: removing the admins first would keep them from hearing about a PayMongo change.
 */
export function adminChangedEmail(
  to: string,
  name: string,
  {
    action,
    organizationName,
    byName,
    at,
    timezone,
    url,
    support,
  }: {
    action: 'REMOVED' | 'DEMOTED';
    organizationName: string;
    byName: string;
    at: Date;
    timezone: string;
    url: string;
    support?: SupportContact;
  },
): EmailMessage {
  name = emailName(name);
  organizationName = singleLine(organizationName);
  byName = emailName(byName);
  const local = toLocal(at, timezone);
  const when = `${localWhen(local.date, local.time)} (${timezone})`;
  const [subject, what] =
    action === 'REMOVED'
      ? [
          `You were removed from ${organizationName} on Kumpas`,
          `${byName} removed you from ${organizationName} on Kumpas on ${when}. You can no longer open it.`,
        ]
      : [
          `You are now staff in ${organizationName} on Kumpas`,
          `${byName} changed your role in ${organizationName} on Kumpas from admin to staff on ${when}. You no longer manage services, settings or staff, and you no longer get the emails sent to admins, such as changes to the PayMongo account.`,
        ];
  return {
    to,
    subject,
    text: [
      `Hello ${name},`,
      '',
      what,
      ...(action === 'DEMOTED' ? ['', url] : []),
      '',
      'If you expected this, there is nothing to do.',
      `If you did not, contact ${byName} directly, by phone or in person rather than by replying to an email: someone else may be using their Kumpas account. They should reset their password with "Forgot password" on the sign-in page, which signs out every session, then check the organization's Members and Payments pages.`,
      ...supportLines(support).flatMap((line) => ['', line]),
    ].join('\n'),
  };
}
