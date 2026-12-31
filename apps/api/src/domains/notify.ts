import type { DomainStatus } from '@agova/validation';
import type { Tx } from '../bookings/bookings';
import type { EmailMessage } from '@agova/notifications';
import { queueEmails } from '../outbox/outbox';
import { domainLiveEmail, domainOffEmail, domainReadyEmail } from './emails';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Emails about domains one person gets for a business in a day, whatever happens to them. */
const MAX_A_DAY = 5;

/**
 * Queues the emails, except one the same person already got in the last day, or one too many:
 * whoever runs a domain's DNS could otherwise switch it back and forth to flood them.
 */
async function queueOnceADay(
  tx: Tx,
  organizationId: string,
  messages: readonly EmailMessage[],
): Promise<void> {
  const recent = await tx.emailOutbox.findMany({
    where: {
      organizationId,
      kind: 'DOMAIN_CHANGE',
      createdAt: { gt: new Date(Date.now() - DAY_MS) },
    },
    select: { toAddress: true, subject: true },
  });
  const due = messages.filter(({ to, subject }) => {
    const theirs = recent.filter((email) => email.toAddress === to);
    return theirs.length < MAX_A_DAY && theirs.every((email) => email.subject !== subject);
  });
  await queueEmails(tx, organizationId, 'DOMAIN_CHANGE', due);
}

/**
 * Saves the emails of a domain's change of status, in the transaction of the change; the outbox
 * loop sends them within a minute. Live: the owner. Off: the owner and admins. Verified: the
 * Kumpas team, who add the certificate. Only verified addresses, as for the security warnings.
 */
export async function queueDomainEmails(
  tx: Tx,
  { webOrigin, teamEmail }: { webOrigin: string; teamEmail?: string | null },
  domain: {
    organizationId: string;
    hostname: string;
    useWww: boolean;
    status: DomainStatus;
    to: DomainStatus;
  },
): Promise<void> {
  const { organizationId, hostname, status: from, to } = domain;
  if (from === to || to === 'PENDING') return;
  const organization = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { name: true, slug: true },
  });
  const organizationName = organization.name;
  if (to === 'VERIFIED') {
    const messages = teamEmail ? [domainReadyEmail(teamEmail, { organizationName, hostname })] : [];
    await queueOnceADay(tx, organizationId, messages);
    return;
  }
  const members = await tx.membership.findMany({
    where: {
      organizationId,
      role: { in: to === 'LIVE' ? ['OWNER'] : ['OWNER', 'ADMIN'] },
      user: { emailVerified: true },
    },
    select: { user: { select: { email: true } } },
  });
  const about = {
    organizationName,
    mainHost: domain.useWww ? `www.${hostname}` : hostname,
    url: `${webOrigin}/o/${organizationId}/website?tab=domain`,
  };
  const bookingPage = `${webOrigin}/b/${organization.slug ?? ''}`;
  await queueOnceADay(
    tx,
    organizationId,
    [...new Set(members.map((m) => m.user.email))].map((address) =>
      to === 'LIVE'
        ? domainLiveEmail(address, { ...about, again: from === 'OFF' })
        : domainOffEmail(address, { ...about, bookingPage }),
    ),
  );
}
