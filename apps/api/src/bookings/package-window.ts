import type { PrismaClient } from '@agova/db';
import { MINUTES_PER_DAY } from '@agova/validation';
import { DomainError } from '../http';
import type { Tx } from './bookings';

// Private package tours close the other departures of the same tour during their days
// (ADR-0014 decision 5). "Closed" is worked out from the private departures themselves, not
// stored, so a departure between two private packages stays closed until both have ended.

export const PACKAGE_BUSY_MESSAGE =
  'Another departure of this tour during these days already has bookings. A private package needs them free.';
export const PACKAGE_HELD_MESSAGE =
  'A private package holds this tour during these days. Please choose another date.';

const DAY_MS = MINUTES_PER_DAY * 60 * 1000;

/** Whether two departures of a package of `days` days overlap. */
export function packagesOverlap(a: Date, b: Date, days: number): boolean {
  return Math.abs(a.getTime() - b.getTime()) < days * DAY_MS;
}

/** The days of a departure's tour when it is a package, else null (no window). */
export function packageDays(service: { tourType: string; durationDays: number | null }) {
  return service.tourType === 'PACKAGE' ? service.durationDays : null;
}

/**
 * For a private package booking: locks the departure and every scheduled departure of the same
 * tour overlapping it, in id order (so two packages booked at once wait for each other instead of
 * deadlocking), then refuses when any of the others has seats taken or is private. Run before the
 * guarded seat update of the booking's own departure.
 */
export async function lockPackageWindow(
  tx: Tx,
  organizationId: string,
  departure: { id: string; serviceId: string; startsAt: Date },
  days: number,
): Promise<void> {
  if (!(await packageWindowFree(tx, organizationId, departure, days))) {
    throw new DomainError('CONFLICT', PACKAGE_BUSY_MESSAGE);
  }
}

/** lockPackageWindow without the refusal: whether the other departures are free. */
export async function packageWindowFree(
  tx: Tx,
  organizationId: string,
  departure: { id: string; serviceId: string; startsAt: Date },
  days: number,
): Promise<boolean> {
  const span = days * DAY_MS;
  const rows = await tx.$queryRaw<{ id: string; seatsTaken: number; isPrivate: boolean }[]>`
    SELECT id, "seatsTaken", "isPrivate" FROM departure
    WHERE "organizationId" = ${organizationId}::uuid AND "serviceId" = ${departure.serviceId}::uuid
      AND status = 'SCHEDULED'
      AND "startsAt" > ${new Date(departure.startsAt.getTime() - span)}
      AND "startsAt" < ${new Date(departure.startsAt.getTime() + span)}
    ORDER BY id
    FOR UPDATE`;
  return rows.every((r) => r.id === departure.id || (r.seatsTaken === 0 && !r.isPrivate));
}

/**
 * Whether a private booking holds another departure of the same package tour overlapping this
 * one. Run after the departure's own row is locked (its guarded seat update), so a private
 * package being booked at the same moment is either committed and seen here, or still waiting
 * for that lock and then sees this booking's seats.
 */
export async function heldByPackage(
  db: Tx | PrismaClient,
  organizationId: string,
  departure: { id: string; serviceId: string; startsAt: Date },
  days: number,
): Promise<boolean> {
  const span = days * DAY_MS;
  const rows = await db.$queryRaw<{ held: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM departure
      WHERE "organizationId" = ${organizationId}::uuid AND "serviceId" = ${departure.serviceId}::uuid
        AND id <> ${departure.id}::uuid AND status = 'SCHEDULED' AND "isPrivate"
        AND "startsAt" > ${new Date(departure.startsAt.getTime() - span)}
        AND "startsAt" < ${new Date(departure.startsAt.getTime() + span)}
    ) AS held`;
  return rows[0]?.held ?? false;
}

/**
 * For departures of package tours: whether a private package of the same tour holds a departure
 * overlapping it (`held`: closed), and whether any overlapping departure has seats taken (`busy`:
 * no private package here). The same rules refuse a booking, above. For lists: one query.
 */
export async function packageWindows(
  db: Tx | PrismaClient,
  organizationId: string,
  rows: readonly {
    id: string;
    serviceId: string;
    startsAt: Date;
    service: { tourType: string; durationDays: number | null };
  }[],
): Promise<Map<string, { held: boolean; busy: boolean }>> {
  const packages = rows.filter((r) => packageDays(r.service) !== null);
  const result = new Map<string, { held: boolean; busy: boolean }>();
  if (packages.length === 0) return result;
  const maxDays = Math.max(...packages.map((r) => r.service.durationDays ?? 0));
  const times = packages.map((r) => r.startsAt.getTime());
  const span = maxDays * 24 * 3_600_000;
  const neighbours = await db.departure.findMany({
    where: {
      organizationId,
      status: 'SCHEDULED',
      serviceId: { in: [...new Set(packages.map((r) => r.serviceId))] },
      startsAt: {
        gt: new Date(Math.min(...times) - span),
        lt: new Date(Math.max(...times) + span),
      },
    },
    select: { id: true, serviceId: true, startsAt: true, seatsTaken: true, isPrivate: true },
  });
  for (const row of packages) {
    const days = row.service.durationDays ?? 0;
    const others = neighbours.filter(
      (n) =>
        n.serviceId === row.serviceId &&
        n.id !== row.id &&
        packagesOverlap(n.startsAt, row.startsAt, days),
    );
    result.set(row.id, {
      held: others.some((n) => n.isPrivate),
      busy: others.some((n) => n.seatsTaken > 0),
    });
  }
  return result;
}
