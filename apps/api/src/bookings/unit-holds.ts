import { fitHolds, type UnitHold } from './rental-units';
import type { PrismaClient } from '@agova/db';
import type { Tx } from './bookings';

// The holds on a listing's hidden units: a rental's items (ADR-0021) or an accommodation's rooms
// (ADR-0022). Callers hold the listing's service row, which every path that writes its units or
// holds locks first. Holds are read by the listing the units belong to (`unitServiceId`): an
// entire house's booking holds units of its rooms.

interface HoldRow {
  id: string;
  unitId: string;
  serviceId: string;
  unitServiceId: string;
  bookingId: string | null;
  outageId: string | null;
  startsAt: Date;
  endsAt: Date | null;
}
export type Hold = UnitHold & Omit<HoldRow, 'startsAt' | 'endsAt'>;

/** The holds not over yet on the units of a listing, or of all the rooms of a house. */
export async function openHolds(
  tx: Tx | PrismaClient,
  organizationId: string,
  unitsOf: string | readonly string[],
  now: Date,
): Promise<Hold[]> {
  const serviceIds = typeof unitsOf === 'string' ? [unitsOf] : unitsOf;
  const rows = await tx.$queryRaw<HoldRow[]>`
    SELECT id, "unitId", "serviceId", "unitServiceId", "bookingId", "outageId",
      lower(period) AS "startsAt", upper(period) AS "endsAt"
    FROM rental_hold
    WHERE "organizationId" = ${organizationId}::uuid AND "unitServiceId" = ANY(${serviceIds}::uuid[])
      AND (upper_inf(period) OR upper(period) > ${now})
    ORDER BY lower(period), id`;
  return rows.map(({ startsAt, endsAt, ...hold }) => ({
    ...hold,
    from: startsAt.getTime(),
    to: endsAt?.getTime() ?? Infinity,
  }));
}

/**
 * Units for `count` new holds of [from, to): ones free for the whole time, if there are enough;
 * otherwise holds that have not started make room by moving to other units. Null when too few are
 * free at some moment.
 */
export function placeUnits(
  unitIds: readonly string[],
  holds: readonly UnitHold[],
  added: { count: number; from: number; to: number },
  now: number,
): { units: string[]; moves: Map<string, string> } | null {
  const free = unitIds.filter(
    (id) => !holds.some((h) => h.unitId === id && h.from < added.to && h.to > added.from),
  );
  return free.length >= added.count
    ? { units: free.slice(0, added.count), moves: new Map() }
    : fitHolds(unitIds, holds, added, now);
}

/** A booking whose units must move is being changed by someone else: tried again. */
export class BookingsBusyError extends Error {}

/**
 * Moves holds that have not started to other units, deleted then inserted, so two may trade
 * places. Everywhere else a booking is locked before its listing; here the listing is locked
 * first, so a booking locked by another transaction is never waited for (that could deadlock).
 */
export async function moveHolds(
  tx: Tx,
  organizationId: string,
  holds: readonly Hold[],
  moves: ReadonlyMap<string, string>,
): Promise<void> {
  const moved = holds.filter((h) => moves.has(h.id));
  if (moved.length === 0) return;
  const bookingIds = [...new Set(moved.flatMap((h) => h.bookingId ?? []))];
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM booking
    WHERE id = ANY(${bookingIds}::uuid[]) AND "organizationId" = ${organizationId}::uuid
      AND status IN ('PENDING', 'CONFIRMED')
    FOR SHARE SKIP LOCKED`;
  if (locked.length < bookingIds.length) throw new BookingsBusyError();
  await tx.$executeRaw`
    DELETE FROM rental_hold
    WHERE "organizationId" = ${organizationId}::uuid AND id = ANY(${moved.map((h) => h.id)}::uuid[])`;
  const rows = moved.map((h) => ({
    id: h.id,
    serviceId: h.serviceId,
    unitServiceId: h.unitServiceId,
    bookingId: h.bookingId,
    outageId: h.outageId,
    unitId: moves.get(h.id),
    from: new Date(h.from).toISOString(),
    to: h.to === Infinity ? null : new Date(h.to).toISOString(),
  }));
  await tx.$executeRaw`
    INSERT INTO rental_hold (id, "organizationId", "serviceId", "unitServiceId", "bookingId",
      "outageId", "unitId", period)
    SELECT h.id, ${organizationId}::uuid, h."serviceId", h."unitServiceId", h."bookingId",
      h."outageId", h."unitId", tstzrange(h."from", h."to", '[)')
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS h(id uuid, "serviceId" uuid, "unitServiceId" uuid, "bookingId" uuid, "outageId" uuid,
        "unitId" uuid, "from" timestamptz, "to" timestamptz)`;
}
