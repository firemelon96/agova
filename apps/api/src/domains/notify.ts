import type { DomainStatus } from '@agova/validation';
import type { Tx } from '../bookings/bookings';
import { queueEmails } from '../outbox/outbox';
import { domainLiveEmail, domainOffEmail, domainReadyEmail } from './emails';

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
    await queueEmails(tx, organizationId, 'DOMAIN_CHANGE', messages);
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
  await queueEmails(
    tx,
    organizationId,
    'DOMAIN_CHANGE',
    [...new Set(members.map((m) => m.user.email))].map((address) =>
      to === 'LIVE'
        ? domainLiveEmail(address, { ...about, again: from === 'OFF' })
        : domainOffEmail(address, { ...about, bookingPage }),
    ),
  );
}
