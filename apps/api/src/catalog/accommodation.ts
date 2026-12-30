import type { PrismaClient } from '@agova/db';
import { clashingSeason } from '@agova/booking';
import {
  accommodationIssues,
  ROOMS_MAX,
  SEASONS_PER_SERVICE_MAX,
  type AccommodationSettings,
  type Service,
  type createAccommodationRequestSchema,
  type seasonRequestSchema,
  type updateAccommodationRequestSchema,
} from '@agova/validation';
import type { z } from 'zod';
import { listingLinks, lockListing, type ListingLinks } from '../bookings/listing-lock';
import { DomainError } from '../http';
import { countRooms, HOUSE_HAS_BOOKINGS, HOUSE_TOO_BIG, houseHasBookings } from './house-rooms';
import { setUnitCount } from './rentals';
import {
  getService,
  lockServices,
  NOT_ACCOMMODATION,
  NOT_FOUND,
  requireBelowServicesMax,
  requireRoomForService,
  SELECT,
  toService,
  type Tx,
} from './services';

// Accommodation (ADR-0022): a room type's or an entire house's settings and its season prices. Its
// rooms are the hidden numbered units rentals use, one for each. Every query is scoped by the
// caller's organization (ADR-0002), and every change locks the service row FOR NO KEY UPDATE
// first, as rentals do, so changes to one listing wait for each other; a house and its rooms
// are locked together (listing-lock).

export { NOT_ACCOMMODATION };
export const SEASON_NOT_FOUND = 'Season not found';
export const TOO_MANY_SEASONS = `Use at most ${SEASONS_PER_SERVICE_MAX} seasons. Remove past ones first.`;

export const HOUSE_IS_ONE =
  'A house with rooms of its own is one house. Its rooms are counted on their own pages.';

/** Two seasons of the same length can't share a night (decision 6). */
export function seasonClashMessage(name: string): string {
  return `“${name}” covers some of these nights and is just as long, so neither would set the price. Change the dates.`;
}

/** Staff are told how far down "how many rooms like this" can go. */
export function roomsHeldMessage(held: number, wanted: number, outOfUse = false): string {
  const why = outOfUse
    ? 'booked for stays still to come or out of use'
    : 'booked for stays still to come';
  return `${held} ${held === 1 ? 'room is' : 'rooms are'} ${why}, so you can't go below ${held}. You asked for ${wanted}.`;
}

const dateValue = (date: string) => new Date(`${date}T00:00:00Z`);

type Settings = Partial<z.output<typeof createAccommodationRequestSchema>>;

/** The settings given, as the service's columns. */
function columns({ roomCount, guestsPerRoom, place, details, ...rest }: Settings) {
  return {
    ...rest,
    ...(roomCount !== undefined && { defaultCapacity: roomCount }),
    ...(guestsPerRoom !== undefined && { guestsPerUnit: guestsPerRoom }),
    ...(place !== undefined && { rentalPlace: place }),
    ...(details !== undefined && { listingDetails: details }),
  };
}

/** Locks the listing's row and returns it; not found unless it is this organization's. */
async function lockAccommodation(
  tx: Tx,
  organizationId: string,
  serviceId: string,
): Promise<Service & { accommodation: AccommodationSettings; links: ListingLinks }> {
  const links = await lockListing(tx, organizationId, serviceId);
  if (!links) throw new DomainError('NOT_FOUND', NOT_FOUND);
  const service = toService(
    await tx.service.findUniqueOrThrow({ where: { id: serviceId }, select: SELECT }),
  );
  const { accommodation } = service;
  if (!accommodation) throw new DomainError('BAD_REQUEST', NOT_ACCOMMODATION);
  return { ...service, accommodation, links };
}

/** A new listing starts as a draft, under the same service limits as tours, with its rooms. */
export async function createAccommodation(
  db: PrismaClient,
  organizationId: string,
  input: z.output<typeof createAccommodationRequestSchema>,
): Promise<Service> {
  const id = await db.$transaction(async (tx) => {
    await lockServices(tx, organizationId);
    await requireRoomForService(tx, organizationId);
    await requireBelowServicesMax(tx, organizationId);
    const { id: serviceId } = await tx.service.create({
      data: {
        ...columns(input),
        name: input.name,
        defaultCapacity: input.roomCount,
        organizationId,
        kind: 'ACCOMMODATION',
        joinerEnabled: false,
        // One night: what its minutes mean is fixed (service_accommodation_check).
        durationMinutes: 1440,
      },
      select: { id: true },
    });
    await setUnitCount(tx, organizationId, serviceId, input.roomCount);
    return serviceId;
  });
  return getService(db, organizationId, id);
}

/**
 * Changes only the settings given. Existing bookings keep what they were sold (decision 6); the
 * rooms go down only to those booked for stays still to come or out of use.
 */
export async function updateAccommodation(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  input: z.output<typeof updateAccommodationRequestSchema>,
): Promise<Service> {
  await db.$transaction(async (tx) => {
    const { accommodation, depositPercent, links } = await lockAccommodation(
      tx,
      organizationId,
      serviceId,
    );
    const issue = accommodationIssues({ ...accommodation, depositPercent, ...input })[0];
    if (issue) throw new DomainError('BAD_REQUEST', issue.message);
    if (links.roomIds.length > 0) {
      // Its rooms are its units: it has none of its own (decision 14).
      if (input.roomCount !== undefined && input.roomCount !== 1) {
        throw new DomainError('CONFLICT', HOUSE_IS_ONE);
      }
    } else if (input.roomCount !== undefined && input.roomCount !== accommodation.roomCount) {
      if (links.houseId !== null && input.roomCount > accommodation.roomCount) {
        // The house's booking holds the rooms it had, so a new one would be sold beside it.
        if (await houseHasBookings(tx, organizationId, links.houseId)) {
          throw new DomainError('CONFLICT', HOUSE_HAS_BOOKINGS);
        }
        const { roomIds } = await listingLinks(tx, organizationId, links.houseId);
        const rooms = await countRooms(tx, organizationId, roomIds);
        if (rooms + input.roomCount - accommodation.roomCount > ROOMS_MAX) {
          throw new DomainError('CONFLICT', HOUSE_TOO_BIG);
        }
      }
      await setUnitCount(tx, organizationId, serviceId, input.roomCount, roomsHeldMessage);
    }
    await tx.service.update({ where: { id: serviceId }, data: columns(input) });
  });
  return getService(db, organizationId, serviceId);
}

type Season = z.output<typeof seasonRequestSchema>;

/** Refuses a season as long as one it shares a night with; the database refuses it too. */
function requireNoClash(others: AccommodationSettings['seasons'], season: Season): void {
  const clash = clashingSeason(others, season);
  if (clash) throw new DomainError('CONFLICT', seasonClashMessage(clash.name));
}

const seasonColumns = (season: Season) => ({
  name: season.name,
  firstNight: dateValue(season.firstNight),
  lastNight: dateValue(season.lastNight),
  nightlyPrice: season.nightlyPrice,
});

export async function addSeason(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  season: Season,
): Promise<Service> {
  await db.$transaction(async (tx) => {
    const { seasons } = (await lockAccommodation(tx, organizationId, serviceId)).accommodation;
    if (seasons.length >= SEASONS_PER_SERVICE_MAX) {
      throw new DomainError('CONFLICT', TOO_MANY_SEASONS);
    }
    requireNoClash(seasons, season);
    await tx.serviceSeason.create({
      data: { ...seasonColumns(season), organizationId, serviceId },
    });
  });
  return getService(db, organizationId, serviceId);
}

export async function updateSeason(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  seasonId: string,
  season: Season,
): Promise<Service> {
  await db.$transaction(async (tx) => {
    const { seasons } = (await lockAccommodation(tx, organizationId, serviceId)).accommodation;
    if (!seasons.some((s) => s.id === seasonId)) {
      throw new DomainError('NOT_FOUND', SEASON_NOT_FOUND);
    }
    requireNoClash(
      seasons.filter((s) => s.id !== seasonId),
      season,
    );
    // Known to be this listing's (above), under its lock.
    await tx.serviceSeason.update({ where: { id: seasonId }, data: seasonColumns(season) });
  });
  return getService(db, organizationId, serviceId);
}

export async function removeSeason(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  seasonId: string,
): Promise<Service> {
  await db.$transaction(async (tx) => {
    await lockAccommodation(tx, organizationId, serviceId);
    const { count } = await tx.serviceSeason.deleteMany({
      where: { id: seasonId, serviceId, organizationId },
    });
    if (count === 0) throw new DomainError('NOT_FOUND', SEASON_NOT_FOUND);
  });
  return getService(db, organizationId, serviceId);
}
