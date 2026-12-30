import type { PrismaClient } from '@agova/db';
import {
  SERVICES_PER_ORGANIZATION_MAX,
  departurePeriodSchema,
  inclusionSchema,
  itineraryDaySchema,
  listingDetailsSchema,
  privateTiersSchema,
  storedDurationMinutes,
  tourConfigIssues,
  type AccommodationSettings,
  type OrganizationPlan,
  type RentalSettings,
  type Service,
  type ServiceStatus,
  type createServiceRequestSchema,
  type replaceServiceFeesRequestSchema,
  type updateServiceRequestSchema,
} from '@agova/validation';
import { z } from 'zod';
import { toLocal } from '../departures/local-time';
import { DomainError } from '../http';

// Service catalog (ADR-0004, booking slice 1). Every query is scoped by the organization id of
// the caller's membership, never by an id from the request (SAD §10.2, ADR-0012).

export const SELECT = {
  id: true,
  name: true,
  description: true,
  status: true,
  confirmationMode: true,
  kind: true,
  tourType: true,
  routeFrom: true,
  routeTo: true,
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
  privateTiers: true,
  depositPercent: true,
  guestsPerUnit: true,
  hourlyPrice: true,
  dailyPrice: true,
  minHours: true,
  minDays: true,
  opensAtMinute: true,
  closesAtMinute: true,
  rentalPlace: true,
  heldAtPickup: true,
  nightlyPrice: true,
  adultsIncluded: true,
  extraAdultFee: true,
  minNights: true,
  checkInMinute: true,
  checkOutMinute: true,
  refundDays: true,
  listingDetails: true,
  seasons: {
    select: { id: true, name: true, firstNight: true, lastNight: true, nightlyPrice: true },
    orderBy: { firstNight: 'asc' },
  },
  roomOf: { select: { house: { select: { id: true, name: true } } } },
  houseRooms: {
    select: {
      room: {
        select: {
          id: true,
          name: true,
          status: true,
          defaultCapacity: true,
          adultsIncluded: true,
          guestsPerUnit: true,
          nightlyPrice: true,
        },
      },
    },
  },
  createdAt: true,
  updatedAt: true,
  fees: {
    select: { id: true, name: true, amount: true, collection: true },
    orderBy: { position: 'asc' },
  },
} as const;

type ServiceRow = Omit<
  Service,
  | 'createdAt'
  | 'updatedAt'
  | 'departurePeriods'
  | 'itinerary'
  | 'inclusions'
  | 'privateTiers'
  | 'rental'
  | 'accommodation'
> & {
  guestsPerUnit: number | null;
  hourlyPrice: number | null;
  dailyPrice: number | null;
  minHours: number | null;
  minDays: number | null;
  opensAtMinute: number | null;
  closesAtMinute: number | null;
  rentalPlace: string | null;
  heldAtPickup: string | null;
  nightlyPrice: number | null;
  adultsIncluded: number | null;
  extraAdultFee: number | null;
  minNights: number | null;
  checkInMinute: number | null;
  checkOutMinute: number | null;
  refundDays: number | null;
  listingDetails: unknown;
  seasons: {
    id: string;
    name: string;
    firstNight: Date;
    lastNight: Date;
    nightlyPrice: number;
  }[];
  roomOf: { house: { id: string; name: string } } | null;
  houseRooms: {
    room: {
      id: string;
      name: string;
      status: Service['status'];
      defaultCapacity: number;
      adultsIncluded: number | null;
      guestsPerUnit: number | null;
      nightlyPrice: number | null;
    };
  }[];
  createdAt: Date;
  updatedAt: Date;
  departurePeriods: unknown;
  itinerary: unknown;
  inclusions: unknown;
  privateTiers: unknown;
};

const details = {
  departurePeriods: z.array(departurePeriodSchema),
  itinerary: z.array(itineraryDaySchema),
  inclusions: z.array(inclusionSchema),
  privateTiers: privateTiersSchema,
};

/** A rental's settings from its columns (ADR-0021), all set on a rental (service_rental_check). */
function rentalOf(row: ServiceRow): RentalSettings | null {
  if (
    row.kind !== 'RENTAL' ||
    row.guestsPerUnit === null ||
    row.opensAtMinute === null ||
    row.closesAtMinute === null ||
    row.rentalPlace === null
  ) {
    return null;
  }
  return {
    itemCount: row.defaultCapacity,
    guestsPerUnit: row.guestsPerUnit,
    hourlyPrice: row.hourlyPrice,
    dailyPrice: row.dailyPrice,
    minHours: row.minHours,
    minDays: row.minDays,
    opensAtMinute: row.opensAtMinute,
    closesAtMinute: row.closesAtMinute,
    place: row.rentalPlace,
    heldAtPickup: row.heldAtPickup,
  };
}

/** A DATE column value as YYYY-MM-DD (Prisma reads DATE as midnight UTC). */
const dateOf = (value: Date) => value.toISOString().slice(0, 10);

/** Accommodation's settings (ADR-0022), all set on it (service_accommodation_check). */
function accommodationOf(row: ServiceRow): AccommodationSettings | null {
  if (
    row.kind !== 'ACCOMMODATION' ||
    row.guestsPerUnit === null ||
    row.adultsIncluded === null ||
    row.extraAdultFee === null ||
    row.nightlyPrice === null ||
    row.minNights === null ||
    row.checkInMinute === null ||
    row.checkOutMinute === null ||
    row.rentalPlace === null
  ) {
    return null;
  }
  return {
    roomCount: row.defaultCapacity,
    guestsPerRoom: row.guestsPerUnit,
    adultsIncluded: row.adultsIncluded,
    extraAdultFee: row.extraAdultFee,
    nightlyPrice: row.nightlyPrice,
    minNights: row.minNights,
    checkInMinute: row.checkInMinute,
    checkOutMinute: row.checkOutMinute,
    place: row.rentalPlace,
    refundDays: row.refundDays,
    details: listingDetailsSchema.parse(row.listingDetails),
    seasons: row.seasons
      .map((season) => ({
        ...season,
        firstNight: dateOf(season.firstNight),
        lastNight: dateOf(season.lastNight),
      }))
      // The longer first where two start on the same night.
      .sort(
        (a, b) =>
          a.firstNight.localeCompare(b.firstNight) || b.lastNight.localeCompare(a.lastNight),
      ),
    house: row.roomOf && { serviceId: row.roomOf.house.id, name: row.roomOf.house.name },
    houseRooms: row.houseRooms
      .map(({ room }) => ({
        serviceId: room.id,
        name: room.name,
        status: room.status,
        roomCount: room.defaultCapacity,
        // All set on accommodation (service_accommodation_check).
        adultsIncluded: room.adultsIncluded ?? 1,
        guestsPerRoom: room.guestsPerUnit ?? 1,
        nightlyPrice: room.nightlyPrice ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.serviceId.localeCompare(b.serviceId)),
  };
}

/** The stored JSON details, checked: they were written by this API from validated input. */
export function toService(row: ServiceRow): Service {
  const {
    guestsPerUnit: _guests,
    hourlyPrice: _hourly,
    dailyPrice: _daily,
    minHours: _minHours,
    minDays: _minDays,
    opensAtMinute: _opens,
    closesAtMinute: _closes,
    rentalPlace: _place,
    heldAtPickup: _held,
    nightlyPrice: _nightly,
    adultsIncluded: _adults,
    extraAdultFee: _extra,
    minNights: _minNights,
    checkInMinute: _checkIn,
    checkOutMinute: _checkOut,
    refundDays: _refund,
    listingDetails: _details,
    seasons: _seasons,
    roomOf: _roomOf,
    houseRooms: _houseRooms,
    ...rest
  } = row;
  return {
    ...rest,
    rental: rentalOf(row),
    accommodation: accommodationOf(row),
    departurePeriods: details.departurePeriods.parse(row.departurePeriods),
    itinerary: details.itinerary.parse(row.itinerary),
    inclusions: details.inclusions.parse(row.inclusions),
    privateTiers: details.privateTiers.parse(row.privateTiers),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const NOT_FOUND = 'Service not found';
export const NOT_ACCOMMODATION = 'This service is not accommodation.';

/** Every service of the organization, archived ones included, by name. */
export async function listServices(db: PrismaClient, organizationId: string): Promise<Service[]> {
  const rows = await db.service.findMany({
    where: { organizationId },
    select: SELECT,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toService);
}

/**
 * For each transfer of the organization with upcoming scheduled trips, the local date of its last
 * trip (ADR-0020: staff schedule each trip, so the list says how far ahead they have).
 */
export async function transferTripsThrough(
  db: PrismaClient,
  organization: { id: string; timezone: string },
  now: Date = new Date(),
): Promise<Record<string, string>> {
  const rows = await db.departure.groupBy({
    by: ['serviceId'],
    where: {
      organizationId: organization.id,
      status: 'SCHEDULED',
      startsAt: { gt: now },
      service: { kind: 'TRANSFER' },
    },
    _max: { startsAt: true },
  });
  const through: Record<string, string> = {};
  for (const row of rows) {
    if (row._max.startsAt)
      through[row.serviceId] = toLocal(row._max.startsAt, organization.timezone).date;
  }
  return through;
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

export type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

/** Serialises the service limit checks of one organization (create, publish again). */
export async function lockServices(tx: Tx, organizationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`service:${organizationId}`}, 0))`;
}

/** Every organization has at most SERVICES_PER_ORGANIZATION_MAX, archived ones included. */
export async function requireBelowServicesMax(tx: Tx, organizationId: string): Promise<void> {
  const count = await tx.service.count({ where: { organizationId } });
  if (count >= SERVICES_PER_ORGANIZATION_MAX) {
    throw new DomainError(
      'CONFLICT',
      `An organization can have at most ${SERVICES_PER_ORGANIZATION_MAX} services. Archived ones count too.`,
    );
  }
}

export function serviceLimitReached(limit: number): string {
  return `You can have up to ${limit} ${limit === 1 ? 'service' : 'services'} (drafts and published). Archive one to add another, or ask the Kumpas team for more.`;
}

/**
 * Refuses one more draft or published service once the business has its limit of them
 * (organization.serviceLimit, owner decision 2026-12-19); archived ones do not count. Run under
 * lockServices.
 */
export async function requireRoomForService(tx: Tx, organizationId: string): Promise<void> {
  const organization = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { serviceLimit: true },
  });
  const active = await tx.service.count({
    where: { organizationId, status: { not: 'ARCHIVED' } },
  });
  if (active >= organization.serviceLimit) {
    throw new DomainError('CONFLICT', serviceLimitReached(organization.serviceLimit));
  }
}

/** The business's service limit, for the Services page. */
export async function serviceLimitOf(db: PrismaClient, organizationId: string): Promise<number> {
  const organization = await db.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { serviceLimit: true },
  });
  return organization.serviceLimit;
}

/**
 * New services start as drafts. The business's own limit (requireRoomForService) applies, and
 * every organization has at most SERVICES_PER_ORGANIZATION_MAX, archived ones included. The counts
 * and the insert run under a per-organization lock, so simultaneous requests cannot pass them.
 */
export async function createService(
  db: PrismaClient,
  organizationId: string,
  input: z.output<typeof createServiceRequestSchema>,
): Promise<Service> {
  const id = await db.$transaction(async (tx) => {
    await lockServices(tx, organizationId);
    await requireRoomForService(tx, organizationId);
    await requireBelowServicesMax(tx, organizationId);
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

export const NEEDS_WEBSITE_PLAN_FOR_DETAILS =
  'Descriptions, itineraries and what is included come with the Website plan. Ask the Kumpas team to move you.';

/**
 * Off the Website plan a trip holds only what booking needs (ADR-0017, amended 2026-12-15): a
 * description, an itinerary or inclusions may be emptied but not written. What is saved stays.
 */
export function requireWebsitePlanForDetails(
  plan: OrganizationPlan,
  input: { description?: string; itinerary?: readonly unknown[]; inclusions?: readonly unknown[] },
): void {
  if (plan === 'WEBSITE') return;
  const writes =
    (input.description !== undefined && input.description.trim() !== '') ||
    (input.itinerary?.length ?? 0) > 0 ||
    (input.inclusions?.length ?? 0) > 0;
  if (writes) throw new DomainError('FORBIDDEN', NEEDS_WEBSITE_PLAN_FOR_DETAILS);
}

export const RENTAL_OWN_FORM = 'A rental is changed with its own settings.';
export const ACCOMMODATION_OWN_FORM = 'Accommodation is changed with its own settings.';

export const RENTAL_NO_FEES = 'A rental has no per-person fees.';
export const ACCOMMODATION_NO_FEES = 'Accommodation has no per-person fees.';

export const KIND_LOCKED =
  'This service has bookings, so it cannot change between tour and transfer. Create a new service instead.';

export const KIND_LOCKED_BY_TRIPS =
  'This transfer has trips scheduled, so it cannot become a tour. Cancel or delete its upcoming trips first.';

export const ROUTE_LOCKED =
  'This transfer has bookings for trips that are not over yet, so its route cannot change until they are cancelled or the trips end.';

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
  plan: OrganizationPlan = 'WEBSITE',
): Promise<Service> {
  await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM service WHERE id = ${serviceId}::uuid AND "organizationId" = ${organizationId}::uuid
      FOR UPDATE`;
    if (locked.length === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
    const current = toService(
      await tx.service.findUniqueOrThrow({ where: { id: serviceId }, select: SELECT }),
    );
    // A rental has its own settings and endpoint (ADR-0021).
    if (current.kind === 'RENTAL') throw new DomainError('BAD_REQUEST', RENTAL_OWN_FORM);
    if (current.kind === 'ACCOMMODATION') {
      throw new DomainError('BAD_REQUEST', ACCOMMODATION_OWN_FORM);
    }
    // A package's stored minutes are derived: turning it into a day tour needs its own minutes.
    if (
      current.tourType === 'PACKAGE' &&
      input.tourType === 'DAY' &&
      input.durationMinutes === undefined
    ) {
      throw new DomainError('BAD_REQUEST', 'Enter the duration.');
    }
    const merged = { ...current, ...input };
    // Off the Website plan the itinerary is hidden from the owner but kept (ADR-0017). A package
    // made shorter would leave saved days past its end, which the owner can't see to fix: those
    // days are dropped with the save instead.
    let data: typeof input = input;
    if (plan !== 'WEBSITE' && input.itinerary === undefined && merged.tourType === 'PACKAGE') {
      const days = merged.durationDays ?? 0;
      const itinerary = current.itinerary.filter((day) => day.day <= days);
      if (itinerary.length !== current.itinerary.length) {
        merged.itinerary = itinerary;
        data = { ...input, itinerary };
      }
    }
    // A tour's type and a package's days decide which dates its bookings hold (ADR-0014 decision
    // 5): not changed while it has bookings on trips not yet over (owner decision, 2026-12-12).
    // Under the row lock, which bookings take shared, so none is made meanwhile.
    // A service's kind is chosen at creation and fixed once it has any booking, past ones
    // included (ADR-0020 decision 9): a booking's places and trip follow its kind.
    if (merged.kind !== current.kind) {
      const booked = await tx.booking.count({
        where: { organizationId, departure: { serviceId } },
      });
      if (booked > 0) throw new DomainError('CONFLICT', KIND_LOCKED);
      // A transfer's scheduled trips would stay on a tour, at times outside its periods (security
      // review, owner decision 2026-12-22): its upcoming trips are cancelled or deleted first. Scheduling takes
      // the row shared, so none is added meanwhile.
      const trips = await tx.departure.count({
        where: { organizationId, serviceId, status: 'SCHEDULED', startsAt: { gt: new Date() } },
      });
      if (trips > 0) throw new DomainError('CONFLICT', KIND_LOCKED_BY_TRIPS);
    }
    // Bookings show their transfer's route, which guests booked on: it stays while any trip
    // booked is not over (owner decision, 2026-12-22), as a tour's type does.
    if (
      current.kind === 'TRANSFER' &&
      (merged.routeFrom !== current.routeFrom || merged.routeTo !== current.routeTo)
    ) {
      const booked = await tx.booking.count({
        where: {
          organizationId,
          status: { in: ['PENDING', 'CONFIRMED'] },
          departure: {
            serviceId,
            status: 'SCHEDULED',
            startsAt: { gt: new Date(Date.now() - current.durationMinutes * 60_000) },
          },
        },
      });
      if (booked > 0) throw new DomainError('CONFLICT', ROUTE_LOCKED);
    }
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
    await tx.service.update({ where: { id: serviceId }, data: { ...data, durationMinutes } });
  });
  return getService(db, organizationId, serviceId);
}

/**
 * PUBLISHED: offered for booking (on the public page once it exists). ARCHIVED: no new bookings;
 * existing ones stay. Setting the status a service already has changes nothing. An archived
 * service can be published again while the business is under its service limit.
 */
export async function setServiceStatus(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  status: Exclude<ServiceStatus, 'DRAFT'>,
): Promise<Service> {
  await db.$transaction(async (tx) => {
    if (status === 'PUBLISHED') {
      // Publishing an archived service again takes a place under the limit; a draft has one.
      await lockServices(tx, organizationId);
      const current = await tx.service.findFirst({
        where: { id: serviceId, organizationId },
        select: { status: true },
      });
      if (!current) throw new DomainError('NOT_FOUND', NOT_FOUND);
      if (current.status === 'ARCHIVED') await requireRoomForService(tx, organizationId);
    }
    const { count } = await tx.service.updateMany({
      where: { id: serviceId, organizationId },
      data: { status },
    });
    if (count === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
  });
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
    const { kind } = await tx.service.findUniqueOrThrow({
      where: { id: serviceId },
      select: { kind: true },
    });
    if (kind === 'RENTAL') throw new DomainError('BAD_REQUEST', RENTAL_NO_FEES);
    if (kind === 'ACCOMMODATION') throw new DomainError('BAD_REQUEST', ACCOMMODATION_NO_FEES);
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
