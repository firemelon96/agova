import type { PrismaClient } from '@agova/db';
import { ROOMS_MAX, type Service } from '@agova/validation';
import { isDeadlock, listingLinks, lockService, HOUSE_CHANGED } from '../bookings/listing-lock';
import { DomainError } from '../http';
import { setUnitCount } from './rentals';
import { getService, NOT_ACCOMMODATION, NOT_FOUND, type Tx } from './services';

// The rooms an entire house is made of (ADR-0022 decision 14). Each room type is its own listing;
// the house has no unit of its own, and its booking holds every room of every type in it. The
// database keeps the same rules (house_room_allowed).

export const HOUSE_HAS_BOOKINGS =
  'The house has a booking not over yet, which holds the rooms it had. Its rooms can change after that stay, or once it is cancelled.';
export const HOUSE_NOT_ONE =
  'Set “How many like this” to 1 first: a house with rooms is one house.';
export const HOUSE_IN_USE =
  'The house itself is out of use. Put it back in use first, then take out its rooms instead.';
export const ROOM_IS_HOUSE = 'This listing is a house with rooms of its own.';
export const HOUSE_IS_ROOM = 'This listing is a room of another house, so it can’t have rooms.';
export const ROOM_IN_OTHER_HOUSE = 'This room is already part of another house.';
export const ROOM_ARCHIVED = 'This room is archived. Publish it again to add it.';
export const ROOM_NOT_IN_HOUSE = 'This room is not part of the house any more.';
export const HOUSE_TOO_BIG = `A house can have at most ${ROOMS_MAX} rooms.`;

/** Whether the house has a booking not yet over, under its lock. */
export async function houseHasBookings(
  tx: Tx,
  organizationId: string,
  houseId: string,
): Promise<boolean> {
  const booking = await tx.booking.findFirst({
    where: {
      organizationId,
      rentalServiceId: houseId,
      status: { in: ['PENDING', 'CONFIRMED'] },
      rentalEndsAt: { gt: new Date() },
    },
    select: { id: true },
  });
  return booking !== null;
}

/** How many rooms these room types have together. */
export function countRooms(tx: Tx, organizationId: string, roomIds: string[]): Promise<number> {
  return tx.rentalUnit.count({
    where: { organizationId, serviceId: { in: roomIds }, removedAt: null },
  });
}

/** The house, then the room, locked in that order; both this organization's accommodation. */
async function lockHouseAndRoom(tx: Tx, organizationId: string, houseId: string, roomId: string) {
  for (const id of [houseId, roomId]) {
    if (!(await lockService(tx, organizationId, id))) {
      throw new DomainError('NOT_FOUND', NOT_FOUND);
    }
  }
  const rows = await tx.service.findMany({
    where: { id: { in: [houseId, roomId] }, organizationId },
    select: { id: true, kind: true, status: true, defaultCapacity: true },
  });
  const house = rows.find((r) => r.id === houseId);
  const room = rows.find((r) => r.id === roomId);
  if (house?.kind !== 'ACCOMMODATION' || room?.kind !== 'ACCOMMODATION') {
    throw new DomainError('BAD_REQUEST', NOT_ACCOMMODATION);
  }
  return { house, room };
}

async function changed(db: PrismaClient, change: (tx: Tx) => Promise<void>): Promise<void> {
  try {
    await db.$transaction(change);
  } catch (err) {
    if (isDeadlock(err)) throw new DomainError('CONFLICT', HOUSE_CHANGED);
    throw err;
  }
}

/**
 * Makes a room type part of a house. With its first one the house gives up its own unit: from then
 * on it is free when all its rooms are. Stays already booked in the room are kept, and close the
 * house on their nights. Adding one it already has changes nothing.
 */
export async function addHouseRoom(
  db: PrismaClient,
  organizationId: string,
  houseId: string,
  roomId: string,
): Promise<Service> {
  if (houseId === roomId) throw new DomainError('BAD_REQUEST', 'Pick another listing.');
  await changed(db, async (tx) => {
    const { house, room } = await lockHouseAndRoom(tx, organizationId, houseId, roomId);
    const ofHouse = await listingLinks(tx, organizationId, houseId);
    const ofRoom = await listingLinks(tx, organizationId, roomId);
    if (ofRoom.houseId === houseId) return;
    if (ofRoom.houseId !== null) throw new DomainError('CONFLICT', ROOM_IN_OTHER_HOUSE);
    if (ofRoom.roomIds.length > 0) throw new DomainError('CONFLICT', ROOM_IS_HOUSE);
    if (ofHouse.houseId !== null) throw new DomainError('CONFLICT', HOUSE_IS_ROOM);
    if (room.status === 'ARCHIVED') throw new DomainError('CONFLICT', ROOM_ARCHIVED);
    if (house.defaultCapacity !== 1) throw new DomainError('CONFLICT', HOUSE_NOT_ONE);
    if (await houseHasBookings(tx, organizationId, houseId)) {
      throw new DomainError('CONFLICT', HOUSE_HAS_BOOKINGS);
    }
    if ((await countRooms(tx, organizationId, [...ofHouse.roomIds, roomId])) > ROOMS_MAX) {
      throw new DomainError('CONFLICT', HOUSE_TOO_BIG);
    }
    // It has no booking not yet over, so only being out of use can hold its unit.
    await setUnitCount(tx, organizationId, houseId, 0, () => HOUSE_IN_USE);
    await tx.houseRoom.create({
      data: { organizationId, houseServiceId: houseId, roomServiceId: roomId },
    });
  });
  return getService(db, organizationId, houseId);
}

/** Takes a room type out of its house. Without any, the house is again one unit of its own. */
export async function removeHouseRoom(
  db: PrismaClient,
  organizationId: string,
  houseId: string,
  roomId: string,
): Promise<Service> {
  await changed(db, async (tx) => {
    await lockHouseAndRoom(tx, organizationId, houseId, roomId);
    const { roomIds } = await listingLinks(tx, organizationId, houseId);
    if (!roomIds.includes(roomId)) throw new DomainError('NOT_FOUND', ROOM_NOT_IN_HOUSE);
    if (await houseHasBookings(tx, organizationId, houseId)) {
      throw new DomainError('CONFLICT', HOUSE_HAS_BOOKINGS);
    }
    await tx.houseRoom.delete({ where: { roomServiceId: roomId, organizationId } });
    if (roomIds.length === 1) await setUnitCount(tx, organizationId, houseId, 1);
  });
  return getService(db, organizationId, houseId);
}
