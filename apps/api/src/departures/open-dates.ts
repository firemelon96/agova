import type { PrismaClient } from '@agova/db';
import {
  SCHEDULE_AHEAD_MAX_DAYS,
  departurePeriodSchema,
  type ServiceKind,
} from '@agova/validation';
import { z } from 'zod';
import { DomainError } from '../http';
import { datesBetween, fromLocal, LocalTimeError, toLocal, weekdayOf } from './local-time';

// Tours are open by default (ADR-0015): every date from now until SCHEDULE_AHEAD_MAX_DAYS ahead,
// on the weekdays the tour runs and not closed, offers one start per departure period. A start
// has no departure row until it is first booked; lists show it with the tour's default seats.

/** What working out a tour's open dates needs. */
export interface OpenDatesService extends DateOpenService {
  id: string;
  departurePeriods: unknown;
  defaultCapacity: number;
}

export const OPEN_DATES_SERVICE_SELECT = {
  id: true,
  kind: true,
  departurePeriods: true,
  operatingWeekdays: true,
  defaultCapacity: true,
} as const;

export interface OpenStart {
  serviceId: string;
  startsAt: Date;
  periodName: string;
  capacity: number;
}

/** A start's key, to match open starts with departures: one per service and instant. */
export const startKey = (serviceId: string, startsAt: Date) =>
  `${serviceId}@${startsAt.toISOString()}`;

/** The closed dates (YYYY-MM-DD) of each service on the local dates `from` to `to`. */
export async function closedDatesOf(
  db: PrismaClient,
  organizationId: string,
  serviceIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, Set<string>>> {
  const result = new Map<string, Set<string>>();
  if (serviceIds.length === 0) return result;
  const rows = await db.serviceClosedDate.findMany({
    where: {
      organizationId,
      serviceId: { in: [...serviceIds] },
      date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) },
    },
    select: { serviceId: true, date: true },
  });
  for (const row of rows) {
    const dates = result.get(row.serviceId) ?? new Set<string>();
    dates.add(row.date.toISOString().slice(0, 10));
    result.set(row.serviceId, dates);
  }
  return result;
}

/** What deciding whether a date is open needs: a transfer has no weekdays or closed dates. */
export interface DateOpenService {
  kind: ServiceKind;
  operatingWeekdays: number[];
}

/**
 * Whether a tour takes new bookings on a local date: a weekday it runs, and not closed. A
 * transfer runs on the trips staff schedule, on any date (ADR-0020 decision 3).
 */
export function dateOpen(
  service: DateOpenService,
  closed: ReadonlySet<string> | undefined,
  date: string,
): boolean {
  if (service.kind === 'TRANSFER') return true;
  return service.operatingWeekdays.includes(weekdayOf(date)) && !closed?.has(date);
}

/**
 * The open starts of `services` on the local dates `from` to `to` that are after `now` and within
 * SCHEDULE_AHEAD_MAX_DAYS of today, earliest first. A tour without departure periods has none.
 * A local time the clocks skip or repeat (daylight saving) is left out, not guessed.
 */
export function openStarts(
  services: readonly OpenDatesService[],
  closedDates: ReadonlyMap<string, ReadonlySet<string>>,
  {
    from,
    to,
    timezone,
    now = new Date(),
  }: { from: string; to: string; timezone: string; now?: Date },
): OpenStart[] {
  const today = toLocal(now, timezone).date;
  const last = toLocal(new Date(now.getTime() + SCHEDULE_AHEAD_MAX_DAYS * 86400000), timezone).date;
  const start = from > today ? from : today;
  const end = to < last ? to : last;
  if (start > end) return [];
  const dates = datesBetween(start, end);
  const starts: OpenStart[] = [];
  for (const service of services) {
    // Only a tour has open starts: a transfer has only the trips staff schedule (ADR-0020
    // decision 3), and a rental has no departures (ADR-0021).
    if (service.kind !== 'TOUR') continue;
    // Stored as JSON, written only through the validated service API (ADR-0014).
    const periods = z.array(departurePeriodSchema).parse(service.departurePeriods);
    if (periods.length === 0) continue;
    const closed = closedDates.get(service.id);
    for (const date of dates) {
      if (!dateOpen(service, closed, date)) continue;
      for (const period of periods) {
        let startsAt: Date;
        try {
          startsAt = fromLocal(date, period.startTime, timezone);
        } catch (err) {
          if (err instanceof LocalTimeError) continue;
          throw err;
        }
        if (startsAt <= now) continue;
        starts.push({
          serviceId: service.id,
          startsAt,
          periodName: period.name,
          capacity: service.defaultCapacity,
        });
      }
    }
  }
  return starts.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/**
 * The starts departures already take, of `serviceIds` on the instants `range`: every scheduled
 * departure, private ones included. A cancelled departure frees its start, which is offered again
 * (owner decision, 2026-12-12).
 */
export async function takenStarts(
  db: PrismaClient,
  organizationId: string,
  serviceIds: readonly string[],
  range: { gte: Date; lt: Date },
): Promise<Set<string>> {
  if (serviceIds.length === 0) return new Set();
  const rows = await db.departure.findMany({
    where: {
      organizationId,
      serviceId: { in: [...serviceIds] },
      startsAt: range,
      status: 'SCHEDULED',
    },
    select: { serviceId: true, startsAt: true },
  });
  return new Set(rows.map((d) => startKey(d.serviceId, d.startsAt)));
}

/**
 * Merges listed departures and the open starts no departure takes, earliest first, cut at
 * `limit`. `rows` is the departure query's result, fetched with `limit + 1` rows, so a cut there
 * is known: open starts after the first row left out are dropped as well. Rows `keep` refuses are
 * left out of the list.
 */
export function mergeOpenStarts<R extends { startsAt: Date }, O>(
  rows: readonly R[],
  starts: readonly OpenStart[],
  taken: ReadonlySet<string>,
  limit: number,
  toOpen: (start: OpenStart) => O,
  keep: (row: R) => boolean = () => true,
): { items: (R | O)[]; truncated: boolean } {
  const cut = rows.length > limit ? rows[limit]?.startsAt : undefined;
  const free = starts.filter(
    (s) => !taken.has(startKey(s.serviceId, s.startsAt)) && (cut === undefined || s.startsAt < cut),
  );
  const merged: { at: number; item: R | O }[] = [
    ...rows
      .slice(0, limit)
      .filter(keep)
      .map((row) => ({ at: row.startsAt.getTime(), item: row })),
    ...free.map((start) => ({ at: start.startsAt.getTime(), item: toOpen(start) })),
  ];
  merged.sort((a, b) => a.at - b.at);
  return {
    items: merged.slice(0, limit).map((m) => m.item),
    truncated: cut !== undefined || merged.length > limit,
  };
}

type Db = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0] | PrismaClient;

export const DATE_CLOSED_MESSAGE =
  'This tour does not run on this date. Please choose another date.';
export const NOT_A_START_MESSAGE =
  'This tour does not start at this time. Please choose one of its start times.';
export const START_PASSED_MESSAGE = 'This departure has started. Bookings close at the start.';

/**
 * Refuses a start whose local date the tour does not run (a weekday off, or a date the business
 * closed, ADR-0015): no new bookings or seats there. Run under the service lock, which closing a
 * date takes exclusively, so a date closed meanwhile is seen.
 */
export async function checkDateOpen(
  db: Db,
  organizationId: string,
  service: { id: string } & DateOpenService,
  startsAt: Date,
  timezone: string,
): Promise<void> {
  if (!(await isDateOpen(db, organizationId, service, startsAt, timezone))) {
    throw new DomainError('CONFLICT', DATE_CLOSED_MESSAGE);
  }
}

/** Whether the tour runs on the local date of `startsAt` (checkDateOpen, without refusing). */
export async function isDateOpen(
  db: Db,
  organizationId: string,
  service: { id: string } & DateOpenService,
  startsAt: Date,
  timezone: string,
): Promise<boolean> {
  if (service.kind === 'TRANSFER') return true;
  const date = toLocal(startsAt, timezone).date;
  const closed = await db.serviceClosedDate.findFirst({
    where: { organizationId, serviceId: service.id, date: new Date(`${date}T00:00:00Z`) },
    select: { id: true },
  });
  return dateOpen(service, closed ? new Set([date]) : undefined, date);
}

/**
 * The departure period of `service` starting at `startsAt`, or a refusal: a start must be one of
 * the tour's open starts (openStarts), in the future and within SCHEDULE_AHEAD_MAX_DAYS. The
 * date itself is checked by checkDateOpen.
 */
export function periodAt(
  service: Pick<OpenDatesService, 'departurePeriods'>,
  startsAt: Date,
  timezone: string,
  now = new Date(),
): string {
  if (startsAt <= now) throw new DomainError('CONFLICT', START_PASSED_MESSAGE);
  if (startsAt.getTime() > now.getTime() + SCHEDULE_AHEAD_MAX_DAYS * 86400000) {
    throw new DomainError(
      'BAD_REQUEST',
      `Book at most ${SCHEDULE_AHEAD_MAX_DAYS / 365} years ahead.`,
    );
  }
  const local = toLocal(startsAt, timezone);
  const periods = z.array(departurePeriodSchema).parse(service.departurePeriods);
  const period = periods.find((p) => {
    if (p.startTime !== local.time) return false;
    try {
      return fromLocal(local.date, p.startTime, timezone).getTime() === startsAt.getTime();
    } catch (err) {
      if (err instanceof LocalTimeError) return false;
      throw err;
    }
  });
  if (!period) throw new DomainError('BAD_REQUEST', NOT_A_START_MESSAGE);
  return period.name;
}

/**
 * The scheduled departure at a tour's start, created with `capacity` (the tour's default seats
 * unless given) when there is none (ADR-0015 decision 4). Run in a transaction holding the
 * service lock (shared, or exclusive for a private trip), after the start is checked (periodAt,
 * checkDateOpen). Two bookings creating the same start meet the one-per-start index: the second
 * insert waits for the first and then skips, and reads the departure it made. A cancelled
 * departure at the start does not count: the index covers scheduled ones only, so a new departure
 * is created beside it, with its own seats (owner decision, 2026-12-12).
 */
export async function departureAtStart(
  tx: Db,
  organizationId: string,
  service: { id: string; defaultCapacity: number },
  start: { startsAt: Date; periodName: string },
  capacity = service.defaultCapacity,
): Promise<{ id: string; serviceId: string; startsAt: Date; created: boolean }> {
  // A cancelled departure at the start is left as it was; a new one takes the start.
  const find = () =>
    tx.departure.findFirst({
      where: {
        organizationId,
        serviceId: service.id,
        startsAt: start.startsAt,
        status: 'SCHEDULED',
      },
      select: { id: true },
    });
  const scheduled = await find();
  if (scheduled) {
    return { id: scheduled.id, serviceId: service.id, startsAt: start.startsAt, created: false };
  }
  const { count } = await tx.departure.createMany({
    data: [
      {
        organizationId,
        serviceId: service.id,
        startsAt: start.startsAt,
        periodName: start.periodName,
        capacity,
      },
    ],
    skipDuplicates: true,
  });
  // The index allows one scheduled departure per start: a concurrent insert made it instead.
  const made = await find();
  if (!made) throw new Error('No scheduled departure at the start after inserting one');
  return { id: made.id, serviceId: service.id, startsAt: start.startsAt, created: count === 1 };
}
