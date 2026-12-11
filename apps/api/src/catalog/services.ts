import type { PrismaClient } from '@agova/db';
import {
  SERVICES_PER_ORGANIZATION_MAX,
  departurePeriodSchema,
  inclusionSchema,
  itineraryDaySchema,
  storedDurationMinutes,
  tourConfigIssues,
  type Service,
  type ServiceStatus,
  type createServiceRequestSchema,
  type replaceServiceFeesRequestSchema,
  type updateServiceRequestSchema,
} from '@agova/validation';
import { z } from 'zod';
import { DomainError } from '../http';

// Service catalog (ADR-0004, booking slice 1). Every query is scoped by the organization id of
// the caller's membership, never by an id from the request (SAD §10.2, ADR-0012).

const SELECT = {
  id: true,
  name: true,
  description: true,
  status: true,
  confirmationMode: true,
  kind: true,
  tourType: true,
  durationMinutes: true,
  durationDays: true,
  durationNights: true,
  joinerEnabled: true,
  departurePeriods: true,
  itinerary: true,
  inclusions: true,
  operatingWeekdays: true,
  defaultCapacity: true,
  adultPrice: true,
  childPrice: true,
  infantPrice: true,
  privatePrice: true,
  depositPercent: true,
  createdAt: true,
  updatedAt: true,
  fees: {
    select: { id: true, name: true, amount: true, collection: true },
    orderBy: { position: 'asc' },
  },
} as const;

type ServiceRow = Omit<
  Service,
  'createdAt' | 'updatedAt' | 'departurePeriods' | 'itinerary' | 'inclusions'
> & {
  createdAt: Date;
  updatedAt: Date;
  departurePeriods: unknown;
  itinerary: unknown;
  inclusions: unknown;
};

const details = {
  departurePeriods: z.array(departurePeriodSchema),
  itinerary: z.array(itineraryDaySchema),
  inclusions: z.array(inclusionSchema),
};

/** The stored JSON details, checked: they were written by this API from validated input. */
function toService(row: ServiceRow): Service {
  return {
    ...row,
    departurePeriods: details.departurePeriods.parse(row.departurePeriods),
    itinerary: details.itinerary.parse(row.itinerary),
    inclusions: details.inclusions.parse(row.inclusions),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const NOT_FOUND = 'Service not found';

/** Every service of the organization, archived ones included, by name. */
export async function listServices(db: PrismaClient, organizationId: string): Promise<Service[]> {
  const rows = await db.service.findMany({
    where: { organizationId },
    select: SELECT,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toService);
}

export async function getService(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
): Promise<Service> {
  const row = await db.service.findFirst({
    where: { id: serviceId, organizationId },
    select: SELECT,
  });
  if (!row) throw new DomainError('NOT_FOUND', NOT_FOUND);
  return toService(row);
}

/**
 * New services start as drafts. An organization has at most SERVICES_PER_ORGANIZATION_MAX; the
 * count and the insert run under a per-organization lock, so simultaneous requests cannot pass it.
 */
export async function createService(
  db: PrismaClient,
  organizationId: string,
  input: z.output<typeof createServiceRequestSchema>,
): Promise<Service> {
  const id = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`service:${organizationId}`}, 0))`;
    const count = await tx.service.count({ where: { organizationId } });
    if (count >= SERVICES_PER_ORGANIZATION_MAX) {
      throw new DomainError(
        'CONFLICT',
        `An organization can have at most ${SERVICES_PER_ORGANIZATION_MAX} services. Archived ones count too.`,
      );
    }
    // The schema checked the tour rules; a package's minutes come from its days (ADR-0014).
    const durationMinutes = storedDurationMinutes(input);
    if (durationMinutes === null) throw new DomainError('BAD_REQUEST', 'Enter the duration.');
    return (
      await tx.service.create({
        data: { ...input, durationMinutes, organizationId },
        select: { id: true },
      })
    ).id;
  });
  return getService(db, organizationId, id);
}

export const TOUR_SHAPE_LOCKED =
  'This tour has bookings for trips that are not over yet. Its tour type and number of days cannot change until they are cancelled or the trips end.';

/**
 * Changes only the fields given. Existing bookings keep the prices they were sold at (ADR-0004),
 * so editing a published service is allowed. The tour rules (ADR-0014) are checked on the service
 * with the changes applied, under a lock on its row, and a package's minutes follow its days.
 */
export async function updateService(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  input: z.output<typeof updateServiceRequestSchema>,
): Promise<Service> {
  await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM service WHERE id = ${serviceId}::uuid AND "organizationId" = ${organizationId}::uuid
      FOR UPDATE`;
    if (locked.length === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
    const current = toService(
      await tx.service.findUniqueOrThrow({ where: { id: serviceId }, select: SELECT }),
    );
    // A package's stored minutes are derived: turning it into a day tour needs its own minutes.
    if (
      current.tourType === 'PACKAGE' &&
      input.tourType === 'DAY' &&
      input.durationMinutes === undefined
    ) {
      throw new DomainError('BAD_REQUEST', 'Enter the duration.');
    }
    const merged = { ...current, ...input };
    // A tour's type and a package's days decide which dates its bookings hold (ADR-0014 decision
    // 5): not changed while it has bookings on trips not yet over (owner decision, 2026-12-12).
    // Under the row lock, which bookings take shared, so none is made meanwhile.
    const reshaped =
      merged.tourType !== current.tourType ||
      (merged.tourType === 'PACKAGE' && merged.durationDays !== current.durationDays);
    if (reshaped) {
      const booked = await tx.booking.count({
        where: {
          organizationId,
          status: { in: ['PENDING', 'CONFIRMED'] },
          departure: {
            serviceId,
            status: 'SCHEDULED',
            startsAt: { gt: new Date(Date.now() - (storedDurationMinutes(current) ?? 0) * 60_000) },
          },
        },
      });
      if (booked > 0) throw new DomainError('CONFLICT', TOUR_SHAPE_LOCKED);
    }
    const issue = tourConfigIssues(merged)[0];
    if (issue) throw new DomainError('BAD_REQUEST', issue.message);
    const durationMinutes = storedDurationMinutes(merged);
    if (durationMinutes === null) throw new DomainError('BAD_REQUEST', 'Enter the duration.');
    // The row is locked and known to be this organization's (above).
    await tx.service.update({ where: { id: serviceId }, data: { ...input, durationMinutes } });
  });
  return getService(db, organizationId, serviceId);
}

/**
 * PUBLISHED: offered for booking (on the public page once it exists). ARCHIVED: no new bookings;
 * existing ones stay. Setting the status a service already has changes nothing. An archived
 * service can be published again.
 */
export async function setServiceStatus(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  status: Exclude<ServiceStatus, 'DRAFT'>,
): Promise<Service> {
  const { count } = await db.service.updateMany({
    where: { id: serviceId, organizationId },
    data: { status },
  });
  if (count === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
  return getService(db, organizationId, serviceId);
}

/** Replaces the service's fees with `fees`, in order, in one transaction. */
export async function replaceServiceFees(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  { fees }: z.output<typeof replaceServiceFeesRequestSchema>,
): Promise<Service> {
  await db.$transaction(async (tx) => {
    // Locks the service row, so two replacements of the same list cannot interleave.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM service WHERE id = ${serviceId}::uuid AND "organizationId" = ${organizationId}::uuid
      FOR UPDATE`;
    if (locked.length === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
    await tx.serviceFee.deleteMany({ where: { serviceId, organizationId } });
    if (fees.length > 0) {
      await tx.serviceFee.createMany({
        data: fees.map((fee, position) => ({ ...fee, position, serviceId, organizationId })),
      });
    }
    await tx.service.update({ where: { id: serviceId }, data: { updatedAt: new Date() } });
  });
  return getService(db, organizationId, serviceId);
}
