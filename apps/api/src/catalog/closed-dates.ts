import type { PrismaClient } from '@agova/db';
import {
  CLOSE_NIGHTS_MAX,
  daysInRange,
  SCHEDULE_AHEAD_MAX_DAYS,
  type ClosedDate,
  type closeDateRequestSchema,
  type listClosedDatesQuerySchema,
} from '@agova/validation';
import type { z } from 'zod';
import { datesBetween, localRange, toLocal } from '../departures/local-time';
import { DomainError } from '../http';

// Closed dates (ADR-0015): a tour runs every operating weekday except the dates closed here.
// Every query is scoped by the organization of the caller's membership (SAD §10.2). Dates are
// calendar dates in the organization's timezone, stored as DATE.

export interface ClosedDatesOrganization {
  id: string;
  timezone: string;
}

const NOT_FOUND = 'Service not found';
export const TRANSFER_NOT_CLOSED =
  'A transfer runs only on the trips you schedule. Cancel a trip instead of closing a date.';
export const CLOSE_ONE_DATE = 'Close one date at a time.';
export const DATE_HAS_BOOKINGS = 'This date has bookings. Cancel them first, then close the date.';

/** A DATE column value as YYYY-MM-DD (Prisma reads DATE as midnight UTC). */
const toDateString = (value: Date) => value.toISOString().slice(0, 10);
const toDateValue = (date: string) => new Date(`${date}T00:00:00Z`);

function addDays(date: string, days: number): string {
  return toDateString(new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000));
}

/** The service's closed dates from `from` to `to`, both included, by date. */
export async function listClosedDates(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  { from, to }: z.output<typeof listClosedDatesQuerySchema>,
): Promise<ClosedDate[]> {
  const service = await db.service.findFirst({
    where: { id: serviceId, organizationId },
    select: { id: true },
  });
  if (!service) throw new DomainError('NOT_FOUND', NOT_FOUND);
  const rows = await db.serviceClosedDate.findMany({
    where: { serviceId, organizationId, date: { gte: toDateValue(from), lte: toDateValue(to) } },
    select: { date: true, note: true },
    orderBy: { date: 'asc' },
  });
  return rows.map((row) => ({ date: toDateString(row.date), note: row.note }));
}

/**
 * Closes `date` for the service, from today to SCHEDULE_AHEAD_MAX_DAYS ahead. A date with a
 * booking that still counts (not cancelled or expired) on a departure starting that day is
 * refused: the bookings are cancelled first. Closing a closed date keeps it and sets the note.
 *
 * On accommodation it is a closed night (ADR-0022 decision 8): no new stay includes it, stays
 * already booked are kept, and `through` closes every night up to that one, all or none.
 *
 * The service row is locked FOR UPDATE, which waits for bookings in progress (they hold it FOR
 * SHARE) and keeps new ones out until the date is closed.
 */
export async function closeDate(
  db: PrismaClient,
  organization: ClosedDatesOrganization,
  serviceId: string,
  date: string,
  { note, through }: z.output<typeof closeDateRequestSchema>,
): Promise<ClosedDate> {
  const today = toLocal(new Date(), organization.timezone).date;
  if (date < today) throw new DomainError('BAD_REQUEST', 'Pick today or a later date.');
  const last = through ?? date;
  const count = daysInRange(date, last);
  if (count < 1 || count > CLOSE_NIGHTS_MAX) {
    throw new DomainError('BAD_REQUEST', `Close 1 to ${CLOSE_NIGHTS_MAX} nights at once.`);
  }
  if (last > addDays(today, SCHEDULE_AHEAD_MAX_DAYS)) {
    throw new DomainError(
      'BAD_REQUEST',
      `Close dates at most ${SCHEDULE_AHEAD_MAX_DAYS / 365} years ahead.`,
    );
  }
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string; kind: string }[]>`
      SELECT id, kind::text FROM service
      WHERE id = ${serviceId}::uuid AND "organizationId" = ${organization.id}::uuid
      FOR UPDATE`;
    if (locked.length === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
    // A transfer runs only on the trips staff schedule: cancel a trip instead (ADR-0020).
    if (locked[0]?.kind === 'TRANSFER') throw new DomainError('BAD_REQUEST', TRANSFER_NOT_CLOSED);
    if (through !== undefined && locked[0]?.kind !== 'ACCOMMODATION') {
      throw new DomainError('BAD_REQUEST', CLOSE_ONE_DATE);
    }
    const bookings = await tx.booking.count({
      where: {
        organizationId: organization.id,
        status: { notIn: ['CANCELLED', 'EXPIRED'] },
        departure: { serviceId, startsAt: localRange(date, date, organization.timezone) },
      },
    });
    if (bookings > 0) throw new DomainError('CONFLICT', DATE_HAS_BOOKINGS);
    for (const night of datesBetween(date, last)) {
      const value = toDateValue(night);
      await tx.serviceClosedDate.upsert({
        where: { serviceId_date: { serviceId, date: value } },
        create: { organizationId: organization.id, serviceId, date: value, note },
        update: { note },
      });
    }
    return { date, note };
  });
}

/** Opens `date` again. Opening a date that is not closed changes nothing. */
export async function reopenDate(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  date: string,
): Promise<void> {
  const service = await db.service.findFirst({
    where: { id: serviceId, organizationId },
    select: { id: true },
  });
  if (!service) throw new DomainError('NOT_FOUND', NOT_FOUND);
  await db.serviceClosedDate.deleteMany({
    where: { serviceId, organizationId, date: toDateValue(date) },
  });
}
