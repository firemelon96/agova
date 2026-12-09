import { singleLine, type EmailMessage } from '@agova/notifications';
import { localWhen } from '../bookings/emails';
import { toLocal } from '../departures/local-time';
import { emailName, supportLines, type SupportContact } from '../organizations/emails';
import type { GatewayChangeRecord } from './gateway';

/**
 * Sent to the organization's owner and admins when its PayMongo account is connected, replaced
 * or disconnected (owner decision, 2026-12-07; ADR-0005). A stolen password and a fresh sign-in
 * could otherwise point deposits at another account unnoticed. Never a key: the secret key's
 * last 4 characters identify the account.
 */
export function gatewayChangeEmail(
  to: string,
  {
    organizationName,
    timezone,
    change,
    url,
    support,
  }: {
    organizationName: string;
    timezone: string;
    change: GatewayChangeRecord;
    url: string;
    support?: SupportContact;
  },
): EmailMessage {
  const organization = singleLine(organizationName);
  const who = emailName(change.changedByName);
  const local = toLocal(change.createdAt, timezone);
  const when = `${localWhen(local.date, local.time)} (${timezone})`;
  const mode = change.mode === 'LIVE' ? 'live' : 'test mode';
  const account = `the PayMongo account whose secret key ends in ${change.secretKeyLast4} (${mode})`;

  const [subject, what] =
    change.action === 'CONNECTED'
      ? [
          `PayMongo connected to ${organization} on Kumpas`,
          `${who} connected ${account} to ${organization} on ${when}. Online deposits now go to that account.`,
        ]
      : change.action === 'REPLACED'
        ? [
            `PayMongo account changed for ${organization} on Kumpas`,
            `${who} replaced the PayMongo keys of ${organization} on ${when}. Online deposits now go to ${account}; before, the secret key ended in ${change.previousSecretKeyLast4 ?? '????'}.`,
          ]
        : [
            `PayMongo disconnected from ${organization} on Kumpas`,
            `${who} disconnected ${account} from ${organization} on ${when}. Services with a deposit can no longer be booked online until PayMongo is connected again.`,
          ];

  return {
    to,
    subject,
    text: [
      'Hello,',
      '',
      what,
      '',
      'If you expected this, there is nothing to do.',
      'If you did not, contact the owner at once: only the owner can change the account, on the Payments page:',
      url,
      '',
      'Owner: if this was not you, reset your password with "Forgot password" on the sign-in page (it signs out every session). Then, on the Payments page, connect your own PayMongo keys again or disconnect PayMongo: until you do, deposits go to the account above.',
      ...supportLines(support).flatMap((line) => ['', line]),
    ].join('\n'),
  };
}
