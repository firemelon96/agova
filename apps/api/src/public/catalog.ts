import type { PrismaClient } from '@agova/db';
import { loadProfile } from '../organizations/profile';
import {
  PUBLIC_DEPARTURES_LIST_MAX,
  REQUEST_CUTOFF_HOURS,
  inclusionSchema,
  itineraryDaySchema,
  type PublicCatalogResponse,
  type PublicDeparture,
  type PublicOrganization,
  type publicDeparturesQuerySchema,
} from '@agova/validation';
import { z } from 'zod';
import { holdLimit } from '../bookings/bookings';
import { packageWindows } from '../bookings/package-window';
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
 * Whether guests may book a published service online (an ON_REQUEST one as a request the business
 * approves, ADR-0004 decision 3). The guest booking checks the same rules under its lock; this
 * only tells the page whether to offer the form. A deposit is paid online, so it needs the
 * organization's PayMongo account (ADR-0005 rule 9); for a request, once approved.
 */
export function bookableOnline(
  service: { depositPercent: number | null },
  onlinePayments: boolean,
): boolean {
  return service.depositPercent === null || onlinePayments;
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
      tourType: true,
      durationDays: true,
      durationNights: true,
      itinerary: true,
      inclusions: true,
      joinerEnabled: true,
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
    organization: { ...publicOrganization, profile: await loadProfile(db, organization.id) },
    services: services.map((service) => ({
      ...service,
      // Stored as JSON, written only through the validated service API (ADR-0014).
      itinerary: z.array(itineraryDaySchema).parse(service.itinerary),
      inclusions: z.array(inclusionSchema).parse(service.inclusions),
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
      periodName: true,
      capacity: true,
      seatsTaken: true,
      service: {
        select: {
          privatePrice: true,
          depositPercent: true,
          confirmationMode: true,
          tourType: true,
          durationDays: true,
        },
      },
    },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: PUBLIC_DEPARTURES_LIST_MAX + 1,
  });
  const listed = rows.slice(0, PUBLIC_DEPARTURES_LIST_MAX);
  // Unpaid holds (deposits waiting, and requests waiting for an answer) take at most half of a
  // departure; the same rule refuses a booking.
  const holds = (row: (typeof listed)[number]) =>
    row.service.depositPercent !== null || row.service.confirmationMode === 'ON_REQUEST';
  const held = await heldSeatsOf(
    db,
    listed.filter(holds).map((row) => row.id),
  );
  const windows = await packageWindows(db, organization.id, listed);
  // Requests close REQUEST_CUTOFF_HOURS before the departure (ADR-0004 decision 3).
  const requestsCloseAt = new Date(Date.now() + REQUEST_CUTOFF_HOURS * 3_600_000);
  return {
    departures: listed.map((row) => {
      const local = toLocal(row.startsAt, organization.timezone);
      const window = windows.get(row.id);
      // Closed by a private package of the same tour (ADR-0014 decision 5): nothing to book.
      const seatsLeft = window?.held ? 0 : Math.max(0, row.capacity - row.seatsTaken);
      const privateAvailable =
        row.service.privatePrice !== null && row.seatsTaken === 0 && !window?.held && !window?.busy;
      return {
        id: row.id,
        serviceId: row.serviceId,
        startsAt: row.startsAt.toISOString(),
        localDate: local.date,
        localTime: local.time,
        periodName: row.periodName,
        seatsLeft,
        onlineSeatsLeft:
          row.service.confirmationMode === 'ON_REQUEST' && row.startsAt <= requestsCloseAt
            ? 0
            : !holds(row)
              ? seatsLeft
              : Math.min(seatsLeft, Math.max(0, holdLimit(row.capacity) - (held.get(row.id) ?? 0))),
        privateAvailable,
        // Online only with a deposit paid within the hold (ADR-0014 decision 6).
        privateOnline:
          privateAvailable &&
          row.service.confirmationMode === 'INSTANT' &&
          row.service.depositPercent !== null,
      };
    }),
    truncated: rows.length > PUBLIC_DEPARTURES_LIST_MAX,
  };
}

/** Seats held by unpaid bookings, per departure (PENDING bookings; each has a hold). */
async function heldSeatsOf(db: PrismaClient, departureIds: string[]): Promise<Map<string, number>> {
  if (departureIds.length === 0) return new Map();
  const groups = await db.booking.groupBy({
    by: ['departureId'],
    where: { departureId: { in: departureIds }, status: 'PENDING' },
    _sum: { seatsHeld: true },
  });
  return new Map(groups.map((g) => [g.departureId, g._sum.seatsHeld ?? 0]));
}
