import type { PrismaClient } from '@agova/db';
import {
  rentalConfigIssues,
  rentalDurationMinutes,
  type OrganizationPlan,
  type Service,
  type createRentalRequestSchema,
  type updateRentalRequestSchema,
} from '@agova/validation';
import type { z } from 'zod';
import { DomainError } from '../http';
import {
  NOT_FOUND,
  getService,
  lockServices,
  requireBelowServicesMax,
  requireRoomForService,
  requireWebsitePlanForDetails,
  type Tx,
} from './services';

// Rentals (ADR-0021): a rental's own settings, and the hidden numbered units behind "how many
// you have". Every query is scoped by the caller's organization (ADR-0002). Every path that
// writes units or holds locks the rental's service row FOR NO KEY UPDATE first (database
// review, 2026-12-22): such paths wait for each other, and foreign-key checks against the row
// (new bookings, units) are not blocked.

export const NOT_A_RENTAL = 'This service is not a rental.';

/** Staff are told how far down "how many you have" can go. */
export function unitsHeldMessage(held: number, wanted: number, outOfUse = false): string {
  const why = outOfUse
    ? 'booked for rentals still to come or out of use'
    : 'booked for rentals still to come';
  return `${held} ${held === 1 ? 'item is' : 'items are'} ${why}, so you can't go below ${held}. You asked for ${wanted}.`;
}

/** Locks the rental's row and returns it; not found unless it is this organization's. */
async function lockRental(tx: Tx, organizationId: string, serviceId: string) {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM service
    WHERE id = ${serviceId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR NO KEY UPDATE`;
  if (locked.length === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
  return tx.service.findUniqueOrThrow({
    where: { id: serviceId },
    select: {
      kind: true,
      defaultCapacity: true,
      guestsPerUnit: true,
      hourlyPrice: true,
      dailyPrice: true,
      minHours: true,
      minDays: true,
      opensAtMinute: true,
      closesAtMinute: true,
    },
  });
}

/**
 * Makes the rental's units not removed match `count` (decision 10), under the rental's lock:
 * more brings back removed units, lowest number first, then adds new numbers; fewer removes the
 * highest-numbered units not held for a rental still to come or out of use, or refuses. The database refuses
 * removing a held unit too (rental_unit_removable). Accommodation's rooms are units too
 * (ADR-0022): a hold is found by whose unit it is on, as an entire house's booking holds its rooms.
 */
export async function setUnitCount(
  tx: Tx,
  organizationId: string,
  serviceId: string,
  count: number,
  heldMessage: typeof unitsHeldMessage = unitsHeldMessage,
): Promise<void> {
  const units = await tx.rentalUnit.findMany({
    where: { organizationId, serviceId },
    select: { id: true, number: true, removedAt: true },
    orderBy: { number: 'asc' },
  });
  const active = units.filter((u) => u.removedAt === null);
  if (count > active.length) {
    const back = units.filter((u) => u.removedAt !== null).slice(0, count - active.length);
    if (back.length > 0) {
      await tx.rentalUnit.updateMany({
        where: { id: { in: back.map((u) => u.id) } },
        data: { removedAt: null },
      });
    }
    const next = (units.at(-1)?.number ?? 0) + 1;
    const added = count - active.length - back.length;
    if (added > 0) {
      await tx.rentalUnit.createMany({
        data: Array.from({ length: added }, (_, i) => ({
          organizationId,
          serviceId,
          number: next + i,
        })),
      });
    }
    return;
  }
  if (count === active.length) return;
  // An outage until further notice has no end, so upper() is null.
  const held = await tx.$queryRaw<{ unitId: string; outOfUse: boolean }[]>`
    SELECT "unitId", bool_or("outageId" IS NOT NULL) AS "outOfUse" FROM rental_hold
    WHERE "organizationId" = ${organizationId}::uuid AND "unitServiceId" = ${serviceId}::uuid
      AND (upper_inf(period) OR upper(period) > now())
    GROUP BY "unitId"`;
  const heldIds = new Set(held.map((h) => h.unitId));
  const free = active.filter((u) => !heldIds.has(u.id)).reverse();
  const remove = active.length - count;
  if (free.length < remove) {
    const outOfUse = held.some((h) => h.outOfUse);
    throw new DomainError('CONFLICT', heldMessage(active.length - free.length, count, outOfUse));
  }
  await tx.rentalUnit.updateMany({
    where: { id: { in: free.slice(0, remove).map((u) => u.id) } },
    data: { removedAt: new Date() },
  });
}

/**
 * New rentals start as drafts, under the same service limits as tours (createService), with one
 * unit per item.
 */
export async function createRental(
  db: PrismaClient,
  organizationId: string,
  input: z.output<typeof createRentalRequestSchema>,
): Promise<Service> {
  const id = await db.$transaction(async (tx) => {
    await lockServices(tx, organizationId);
    await requireRoomForService(tx, organizationId);
    await requireBelowServicesMax(tx, organizationId);
    const { itemCount, place, ...settings } = input;
    const { id: serviceId } = await tx.service.create({
      data: {
        ...settings,
        organizationId,
        kind: 'RENTAL',
        joinerEnabled: false,
        defaultCapacity: itemCount,
        rentalPlace: place,
        durationMinutes: rentalDurationMinutes(input),
      },
      select: { id: true },
    });
    await tx.rentalUnit.createMany({
      data: Array.from({ length: itemCount }, (_, i) => ({
        organizationId,
        serviceId,
        number: i + 1,
      })),
    });
    return serviceId;
  });
  return getService(db, organizationId, id);
}

/**
 * Changes only the settings given. Existing bookings keep their price, period and items (decision
 * 11); "how many you have" goes down only to the items booked for rentals still to come.
 */
export async function updateRental(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  input: z.output<typeof updateRentalRequestSchema>,
  plan: OrganizationPlan = 'WEBSITE',
): Promise<Service> {
  requireWebsitePlanForDetails(plan, input);
  await db.$transaction(async (tx) => {
    const current = await lockRental(tx, organizationId, serviceId);
    if (
      current.kind !== 'RENTAL' ||
      current.opensAtMinute === null ||
      current.closesAtMinute === null
    ) {
      throw new DomainError('BAD_REQUEST', NOT_A_RENTAL);
    }
    const merged = {
      hourlyPrice: current.hourlyPrice,
      dailyPrice: current.dailyPrice,
      minHours: current.minHours,
      minDays: current.minDays,
      opensAtMinute: current.opensAtMinute,
      closesAtMinute: current.closesAtMinute,
      ...input,
    };
    const issue = rentalConfigIssues(merged)[0];
    if (issue) throw new DomainError('BAD_REQUEST', issue.message);
    const { itemCount, place, ...settings } = input;
    if (itemCount !== undefined) await setUnitCount(tx, organizationId, serviceId, itemCount);
    await tx.service.update({
      where: { id: serviceId },
      data: {
        ...settings,
        ...(itemCount !== undefined && { defaultCapacity: itemCount }),
        ...(place !== undefined && { rentalPlace: place }),
        durationMinutes: rentalDurationMinutes(merged),
      },
    });
  });
  return getService(db, organizationId, serviceId);
}
