import type { PrismaClient } from '@agova/db';
import { DomainError } from '../http';
import type { Tx } from './bookings';

// Locks for accommodation (ADR-0022 decision 14). An entire house's booking holds the units of its
// rooms, so a house and its rooms are changed one at a time: every path that writes the units,
// holds or rooms of either locks the house first, then its rooms in order of id. The database's
// own triggers take the same order (house_room_allowed, rental_unit_house_free).

export const HOUSE_CHANGED = 'The rooms of this house have just changed. Please try again.';

export interface ListingLinks {
  /** The house this room type is part of. */
  houseId: string | null;
  /** The room types this house is made of, in order of id; empty when it is not a house. */
  roomIds: string[];
}

export async function listingLinks(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
): Promise<ListingLinks> {
  const links = await db.houseRoom.findMany({
    where: { organizationId, OR: [{ roomServiceId: serviceId }, { houseServiceId: serviceId }] },
    select: { roomServiceId: true, houseServiceId: true },
    orderBy: { roomServiceId: 'asc' },
  });
  return {
    houseId: links.find((l) => l.roomServiceId === serviceId)?.houseServiceId ?? null,
    roomIds: links.filter((l) => l.houseServiceId === serviceId).map((l) => l.roomServiceId),
  };
}

/** Locks one service row; false when it is not this organization's. */
export async function lockService(tx: Tx, organizationId: string, id: string): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM service
    WHERE id = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR NO KEY UPDATE`;
  return locked.length > 0;
}

/**
 * Locks a listing with what shares its rooms: the house it is part of, or the rooms it is made
 * of. Null when it is not this organization's. A listing in no house locks its own row only.
 */
export async function lockListing(
  tx: Tx,
  organizationId: string,
  serviceId: string,
): Promise<ListingLinks | null> {
  const before = await listingLinks(tx, organizationId, serviceId);
  if (before.houseId !== null) await lockService(tx, organizationId, before.houseId);
  if (!(await lockService(tx, organizationId, serviceId))) return null;
  for (const id of before.roomIds) await lockService(tx, organizationId, id);
  // They may have changed while waiting. The house's rooms cannot change once it is locked, but
  // locking what was missed now could break the order above.
  const after = await listingLinks(tx, organizationId, serviceId);
  if (after.houseId !== before.houseId || after.roomIds.join() !== before.roomIds.join()) {
    throw new DomainError('CONFLICT', HOUSE_CHANGED);
  }
  return after;
}

/** Whether `err` is PostgreSQL ending one of two transactions that wait for each other. */
export function isDeadlock(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const message = err instanceof Error ? err.message : '';
  return `${message} ${JSON.stringify(err)}`.includes('40P01');
}
