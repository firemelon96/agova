import { needsDepositOnline } from '@agova/booking';
import type { PrismaClient } from '@agova/db';
import { toImage } from '../media/photos';
import type { ImageStorage } from '../media/storage';
import { loadProfile } from '../organizations/profile';
import {
  type OrganizationPlan,
  PUBLIC_DEPARTURES_LIST_MAX,
  REQUEST_CUTOFF_HOURS,
  SCHEDULE_AHEAD_MAX_DAYS,
  inclusionSchema,
  itineraryDaySchema,
  privateTiersSchema,
  type PublicCatalogResponse,
  type PublicDeparture,
  type PublicRental,
  type PublicStay,
  listingDetailsSchema,
  type PublicOrganization,
  type publicDeparturesQuerySchema,
} from '@agova/validation';
import { z } from 'zod';
import { holdLimit } from '../bookings/bookings';
import { packageWindows } from '../bookings/package-window';
import { localRange, toLocal } from '../departures/local-time';
import {
  OPEN_DATES_SERVICE_SELECT,
  closedDatesOf,
  dateOpen,
  mergeOpenStarts,
  openStarts,
  startKey,
  takenStarts,
} from '../departures/open-dates';

// What the public booking page reads (ADR-0004 slice 2). The organization comes only from its
// slug; every query is scoped by the id found for it, never by an id from the request.

export interface PublicOrganizationContext extends PublicOrganization {
  id: string;
  /**
   * What the trip pages show (ADR-0017, amended 2026-12-15): on "Booking page and widget" only what
   * booking needs; descriptions, photos, itineraries and inclusions come with "Website".
   */
  plan: OrganizationPlan;
}

const SLUG_SHAPE = /^[a-z0-9-]{3,40}$/;

/** A calendar date `days` later. */
function addLocalDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** The organization with this public address, or null (also for an address that cannot exist). */
export async function findPublicOrganization(
  db: PrismaClient,
  slug: string,
): Promise<PublicOrganizationContext | null> {
  if (!SLUG_SHAPE.test(slug)) return null;
  const row = await db.organization.findUnique({
    where: { slug },
    select: { id: true, slug: true, name: true, timezone: true, currency: true, plan: true },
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
  /** Where photos are served from; null when photo uploads are off, and then none are shown. */
  imageStorage: ImageStorage | null,
): Promise<PublicCatalogResponse> {
  const services = await db.service.findMany({
    // Rentals and accommodation are listed apart: booked for a period, not on a departure
    // (ADR-0021, ADR-0022).
    where: {
      organizationId: organization.id,
      status: 'PUBLISHED',
      kind: { in: ['TOUR', 'TRANSFER'] },
    },
    select: {
      id: true,
      name: true,
      description: true,
      confirmationMode: true,
      durationMinutes: true,
      kind: true,
      routeFrom: true,
      routeTo: true,
      tourType: true,
      durationDays: true,
      durationNights: true,
      itinerary: true,
      inclusions: true,
      joinerEnabled: true,
      operatingWeekdays: true,
      adultPrice: true,
      childPrice: true,
      infantPrice: true,
      privatePrice: true,
      privateTiers: true,
      depositPercent: true,
      fees: {
        select: { name: true, amount: true, collection: true },
        orderBy: { position: 'asc' },
      },
      photos: {
        select: { image: { select: { id: true, key: true, width: true, height: true } } },
        orderBy: { position: 'asc' },
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const rentals = await db.service.findMany({
    where: { organizationId: organization.id, status: 'PUBLISHED', kind: 'RENTAL' },
    select: {
      id: true,
      name: true,
      description: true,
      confirmationMode: true,
      guestsPerUnit: true,
      hourlyPrice: true,
      dailyPrice: true,
      minHours: true,
      minDays: true,
      opensAtMinute: true,
      closesAtMinute: true,
      rentalPlace: true,
      heldAtPickup: true,
      depositPercent: true,
      photos: {
        select: { image: { select: { id: true, key: true, width: true, height: true } } },
        orderBy: { position: 'asc' },
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const today = toLocal(new Date(), organization.timezone).date;
  const link = { select: { id: true, name: true, status: true } } as const;
  const stays = await db.service.findMany({
    where: { organizationId: organization.id, status: 'PUBLISHED', kind: 'ACCOMMODATION' },
    select: {
      id: true,
      name: true,
      description: true,
      confirmationMode: true,
      defaultCapacity: true,
      guestsPerUnit: true,
      adultsIncluded: true,
      extraAdultFee: true,
      nightlyPrice: true,
      minNights: true,
      checkInMinute: true,
      checkOutMinute: true,
      rentalPlace: true,
      depositPercent: true,
      refundDays: true,
      listingDetails: true,
      // Without its name, which is for the team (decision 6).
      seasons: {
        where: { lastNight: { gte: new Date(`${today}T00:00:00Z`) } },
        select: { firstNight: true, lastNight: true, nightlyPrice: true },
        orderBy: { firstNight: 'asc' },
      },
      roomOf: { select: { house: link } },
      houseRooms: { select: { room: link } },
      photos: {
        select: { image: { select: { id: true, key: true, width: true, height: true } } },
        orderBy: { position: 'asc' },
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const [closed, profile] = await Promise.all([
    closedDatesOf(
      db,
      organization.id,
      [...services, ...rentals].map((s) => s.id),
      today,
      addLocalDays(today, SCHEDULE_AHEAD_MAX_DAYS),
    ),
    loadProfile(db, organization.id),
  ]);
  const { id: _id, plan, ...publicOrganization } = organization;
  // Off the Website plan a trip shows only what booking needs; what is saved is kept, not sent.
  const full = plan === 'WEBSITE';
  return {
    organization: { ...publicOrganization, profile },
    services: services.map(({ photos, ...service }) => ({
      ...service,
      description: full ? service.description : '',
      photos: full && imageStorage ? photos.map((p) => toImage(imageStorage, p.image)) : [],
      // Stored as JSON, written only through the validated service API (ADR-0014).
      itinerary: full ? z.array(itineraryDaySchema).parse(service.itinerary) : [],
      inclusions: full ? z.array(inclusionSchema).parse(service.inclusions) : [],
      privateTiers: privateTiersSchema.parse(service.privateTiers),
      closedDates: [...(closed.get(service.id) ?? [])].sort(),
      bookableOnline: bookableOnline(service, onlinePayments),
    })),
    rentals: rentals.map(({ photos, confirmationMode, rentalPlace, ...rental }): PublicRental => {
      const { guestsPerUnit, opensAtMinute, closesAtMinute } = rental;
      if (
        guestsPerUnit === null ||
        opensAtMinute === null ||
        closesAtMinute === null ||
        rentalPlace === null
      ) {
        throw new Error('A rental without its settings (service_rental_check)');
      }
      return {
        ...rental,
        guestsPerUnit,
        opensAtMinute,
        closesAtMinute,
        place: rentalPlace,
        description: full ? rental.description : '',
        photos: full && imageStorage ? photos.map((p) => toImage(imageStorage, p.image)) : [],
        closedDates: [...(closed.get(rental.id) ?? [])].sort(),
        bookableOnline: confirmationMode === 'INSTANT' && bookableOnline(rental, onlinePayments),
      };
    }),
    accommodation: stays.map((stay): PublicStay => {
      const { guestsPerUnit, adultsIncluded, extraAdultFee, nightlyPrice, minNights } = stay;
      const { checkInMinute, checkOutMinute, rentalPlace: place, depositPercent } = stay;
      if (
        guestsPerUnit === null ||
        adultsIncluded === null ||
        extraAdultFee === null ||
        nightlyPrice === null ||
        minNights === null ||
        checkInMinute === null ||
        checkOutMinute === null ||
        place === null
      ) {
        throw new Error('Accommodation without its settings (service_accommodation_check)');
      }
      const date = (value: Date) => value.toISOString().slice(0, 10);
      const links = [stay.roomOf?.house, ...stay.houseRooms.map((r) => r.room)];
      const [house, ...rooms] = links.map((s) =>
        s?.status === 'PUBLISHED' ? { id: s.id, name: s.name } : null,
      );
      const details = listingDetailsSchema.parse(stay.listingDetails);
      const needsDeposit = needsDepositOnline({
        placeType: details.placeType,
        hasRooms: stay.houseRooms.length > 0,
      });
      return {
        id: stay.id,
        name: stay.name,
        description: full ? stay.description : '',
        roomCount: stay.defaultCapacity,
        guestsPerRoom: guestsPerUnit,
        adultsIncluded,
        extraAdultFee,
        nightlyPrice,
        seasons: stay.seasons.map((s) => ({
          firstNight: date(s.firstNight),
          lastNight: date(s.lastNight),
          nightlyPrice: s.nightlyPrice,
        })),
        minNights,
        checkInMinute,
        checkOutMinute,
        place,
        depositPercent,
        refundDays: depositPercent === null ? null : stay.refundDays,
        details,
        house: house ?? null,
        rooms: rooms
          .filter((r) => r !== null)
          .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
        photos: full && imageStorage ? stay.photos.map((p) => toImage(imageStorage, p.image)) : [],
        bookableOnline:
          stay.confirmationMode === 'INSTANT' &&
          (depositPercent !== null || !needsDeposit) &&
          bookableOnline(stay, onlinePayments),
      };
    }),
  };
}

/**
 * Departures guests may see on the local dates `from` to `to`, of published services: scheduled,
 * not yet started, not held by a private group, on a date open for the tour, and the open starts
 * of published tours no departure takes yet (ADR-0015, `id` null). Full ones are included.
 */
export async function listPublicDepartures(
  db: PrismaClient,
  organization: PublicOrganizationContext,
  query: z.output<typeof publicDeparturesQuerySchema>,
): Promise<{ departures: PublicDeparture[]; truncated: boolean }> {
  const now = new Date();
  const range = localRange(query.from, query.to, organization.timezone);
  const serviceSelect = {
    privatePrice: true,
    privateTiers: true,
    depositPercent: true,
    confirmationMode: true,
    kind: true,
    tourType: true,
    durationDays: true,
    operatingWeekdays: true,
  } as const;
  const found = await db.departure.findMany({
    where: {
      organizationId: organization.id,
      status: 'SCHEDULED',
      isPrivate: false,
      startsAt: { ...range, gt: now },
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
      service: { select: serviceSelect },
    },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: PUBLIC_DEPARTURES_LIST_MAX + 1,
  });
  type Row = (typeof found)[number] & { open?: true };
  const rows: Row[] = found;
  const services = await db.service.findMany({
    where: {
      organizationId: organization.id,
      status: 'PUBLISHED',
      kind: { in: ['TOUR', 'TRANSFER'] },
      ...(query.serviceId ? { id: query.serviceId } : {}),
    },
    select: { ...OPEN_DATES_SERVICE_SELECT, ...serviceSelect },
  });
  const closed = await closedDatesOf(
    db,
    organization.id,
    [...new Set([...services.map((s) => s.id), ...rows.map((r) => r.serviceId)])],
    query.from,
    query.to,
  );
  const starts = openStarts(services, closed, {
    ...query,
    timezone: organization.timezone,
    now,
  });
  const taken = await takenStarts(
    db,
    organization.id,
    [...new Set(starts.map((s) => s.serviceId))],
    range,
  );
  const byId = new Map(services.map((s) => [s.id, s]));
  const { items: listed, truncated } = mergeOpenStarts(
    rows,
    starts,
    taken,
    PUBLIC_DEPARTURES_LIST_MAX,
    (start): Row => {
      const service = byId.get(start.serviceId);
      if (!service) throw new Error('Open start of an unknown service');
      return {
        id: `open:${startKey(start.serviceId, start.startsAt)}`,
        open: true,
        serviceId: start.serviceId,
        startsAt: start.startsAt,
        periodName: start.periodName,
        capacity: start.capacity,
        seatsTaken: 0,
        service,
      };
    },
    // A departure on a date the business closed, or a weekday the tour does not run, takes no
    // new bookings (ADR-0015); for a package only its start date counts.
    (row) =>
      dateOpen(
        row.service,
        closed.get(row.serviceId),
        toLocal(row.startsAt, organization.timezone).date,
      ),
  );
  // Unpaid holds (deposits waiting, and requests waiting for an answer) take at most half of a
  // departure; the same rule refuses a booking.
  const holds = (row: Row) =>
    row.service.depositPercent !== null || row.service.confirmationMode === 'ON_REQUEST';
  const held = await heldSeatsOf(
    db,
    listed.filter((row) => holds(row) && !row.open).map((row) => row.id),
  );
  const windows = await packageWindows(db, organization.id, listed);
  // Requests close REQUEST_CUTOFF_HOURS before the departure (ADR-0004 decision 3).
  const requestsCloseAt = new Date(now.getTime() + REQUEST_CUTOFF_HOURS * 3_600_000);
  return {
    departures: listed.map((row) => {
      const local = toLocal(row.startsAt, organization.timezone);
      const window = windows.get(row.id);
      // Closed by a private package of the same tour (ADR-0014 decision 5): nothing to book.
      const seatsLeft = window?.held ? 0 : Math.max(0, row.capacity - row.seatsTaken);
      const privateOffered =
        row.service.privatePrice !== null ||
        privateTiersSchema.parse(row.service.privateTiers).length > 0;
      const privateAvailable =
        privateOffered && row.seatsTaken === 0 && !window?.held && !window?.busy;
      return {
        id: row.open ? null : row.id,
        serviceId: row.serviceId,
        startsAt: row.startsAt.toISOString(),
        localDate: local.date,
        localTime: local.time,
        periodName: row.periodName,
        seatsLeft,
        capacity: row.service.kind === 'TRANSFER' ? row.capacity : null,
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
        closed: window?.held ?? false,
      };
    }),
    truncated,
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
  const held = new Map<string, number>();
  for (const g of groups)
    if (g.departureId !== null) held.set(g.departureId, g._sum.seatsHeld ?? 0);
  return held;
}
