import { queueEmails } from '../outbox/outbox';
import type { Tx } from '../bookings/bookings';
import type { SupportContact } from '../organizations/emails';
import { gatewayChangeEmail } from './emails';
import type { GatewayChangeRecord } from './gateway';

/**
 * Saves the emails of a change of the PayMongo account, in the transaction of the change, for
 * the organization's owner and admins with a verified address (owner decisions, 2026-12-07 and
 * 2026-12-08; ADR-0005). They are sent after the answer and retried for 24 hours by the outbox.
 * Returns their ids; none means nobody could be warned, which the caller logs as an error.
 */
export async function queueGatewayChangeEmails(
  tx: Tx,
  webOrigin: string,
  organizationId: string,
  change: GatewayChangeRecord,
  support?: SupportContact,
): Promise<string[]> {
  const organization = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { name: true, timezone: true },
  });
  const members = await tx.membership.findMany({
    where: { organizationId, role: { in: ['OWNER', 'ADMIN'] }, user: { emailVerified: true } },
    select: { user: { select: { email: true } } },
  });
  const recipients = [...new Set(members.map((m) => m.user.email))];
  const url = new URL(`/o/${organizationId}/payments`, webOrigin).toString();
  return queueEmails(
    tx,
    organizationId,
    'GATEWAY_CHANGE',
    recipients.map((to) =>
      gatewayChangeEmail(to, {
        organizationName: organization.name,
        timezone: organization.timezone,
        change,
        url,
        ...(support ? { support } : {}),
      }),
    ),
  );
}
