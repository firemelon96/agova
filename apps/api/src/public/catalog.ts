import type { PrismaClient } from '@agova/db';
import {
  PUBLIC_DEPARTURES_LIST_MAX,
  type PublicCatalogResponse,
  type PublicDeparture,
  type PublicOrganization,
  type publicDeparturesQuerySchema,
} from '@agova/validation';
import type { z } from 'zod';
import { localRange, toLocal } from '../departures/local-time';

// What the public booking page reads (ADR-0004 slice 2). The organization comes only from its
// slug; every query is scoped by the id found for it, never by an id from the request.

export interface PublicOrganizationContext extends PublicOrganization {
  id: string;
}

const SLUG_SHAPE = /^[a-z0-9-]{3,40}$/;

/** The organization with this public address, or null (also for an address that cannot exist). */
export async function findPublicOrganization(
  db: PrismaClient,
  slug: string,
): Promise<PublicOrganizationContext | null> {
  if (!SLUG_SHAPE.test(slug)) return null;
  const row = await db.organization.findUnique({
    where: { slug },
    select: { id: true, slug: true, name: true, timezone: true, currency: true },
  });
  return row?.slug ? { ...row, slug: row.slug } : null;
}

/**
 * Whether guests may book a published service online. The guest booking checks the same rules
 * under its lock; this only tells the page whether to offer the form.
 * - ON_REQUEST services wait for the business's approval (owner decision, 2026-12-07).
 * - A deposit is paid online, so it needs the organization's PayMongo account (ADR-0005 rule 9).
 */
export function bookableOnline(
  service: { confirmationMode: 'INSTANT' | 'ON_REQUEST'; depositPercent: number | null },
  onlinePayments: boolean,
): boolean {
  return (
    service.confirmationMode === 'INSTANT' && (service.depositPercent === null || onlinePayments)
  );
}

/** The organization's published services, by name. Drafts and archived services are not shown. */
export async function getPublicCatalog(
  db: PrismaClient,
  organization: PublicOrganizationContext,
  /** Whether the organization takes deposits online now (onlinePaymentsOpen). */
  onlinePayments: boolean,
): Promise<PublicCatalogResponse> {
  const services = await db.service.findMany({
    where: { organizationId: organization.id, status: 'PUBLISHED' },
    select: {
      id: true,
      name: true,
      description: true,
      confirmationMode: true,
      durationMinutes: true,
      adultPrice: true,
      childPrice: true,
      infantPrice: true,
      privatePrice: true,
      depositPercent: true,
      fees: {
        select: { name: true, amount: true, collection: true },
        orderBy: { position: 'asc' },
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const { id: _id, ...publicOrganization } = organization;
  return {
    organization: publicOrganization,
    services: services.map((service) => ({
      ...service,
      bookableOnline: bookableOnline(service, onlinePayments),
    })),
  };
}

/**
 * Departures guests may see on the local dates `from` to `to`: scheduled, not yet started, not
 * held by a private group, of a published service. Full ones are included.
 */
export async function listPublicDepartures(
  db: PrismaClient,
  organization: PublicOrganizationContext,
  query: z.output<typeof publicDeparturesQuerySchema>,
): Promise<{ departures: PublicDeparture[]; truncated: boolean }> {
  const rows = await db.departure.findMany({
    where: {
      organizationId: organization.id,
      status: 'SCHEDULED',
      isPrivate: false,
      startsAt: { ...localRange(query.from, query.to, organization.timezone), gt: new Date() },
      service: { status: 'PUBLISHED' },
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
    },
    select: {
      id: true,
      serviceId: true,
      startsAt: true,
      capacity: true,
      seatsTaken: true,
      service: { select: { privatePrice: true } },
    },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: PUBLIC_DEPARTURES_LIST_MAX + 1,
  });
  return {
    departures: rows.slice(0, PUBLIC_DEPARTURES_LIST_MAX).map((row) => {
      const local = toLocal(row.startsAt, organization.timezone);
      return {
        id: row.id,
        serviceId: row.serviceId,
        startsAt: row.startsAt.toISOString(),
        localDate: local.date,
        localTime: local.time,
        seatsLeft: Math.max(0, row.capacity - row.seatsTaken),
        privateAvailable: row.service.privatePrice !== null && row.seatsTaken === 0,
      };
    }),
    truncated: rows.length > PUBLIC_DEPARTURES_LIST_MAX,
  };
}
