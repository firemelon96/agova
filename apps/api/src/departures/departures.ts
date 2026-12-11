import type { PrismaClient } from '@agova/db';
import {
  DEPARTURES_LIST_MAX,
  DEPARTURES_PER_REQUEST_MAX,
  SCHEDULE_AHEAD_MAX_DAYS,
  UPCOMING_DEPARTURES_PER_SERVICE_MAX,
  departurePeriodSchema,
  type createDeparturesRequestSchema,
  type Departure,
  type listDeparturesQuerySchema,
} from '@agova/validation';
import { z } from 'zod';
import { packageWindows } from '../bookings/package-window';
import { DomainError } from '../http';
import {
  datesBetween,
  fromLocal,
  LocalTimeError,
  localRange,
  toLocal,
  weekdayOf,
} from './local-time';

// Departures (ADR-0004, booking slice 1). Every query is scoped by the organization of the
// caller's membership (SAD §10.2). Seats taken change only in the booking module (part 5).

export interface OrganizationContext {
  id: string;
  timezone: string;
}

const SELECT = {
  id: true,
  serviceId: true,
  startsAt: true,
  capacity: true,
  seatsTaken: true,
  isPrivate: true,
  periodName: true,
  status: true,
  service: { select: { name: true, tourType: true, durationDays: true } },
} as const;

interface DepartureRow {
  id: string;
  serviceId: string;
  startsAt: Date;
  capacity: number;
  seatsTaken: number;
  isPrivate: boolean;
  periodName: string | null;
  status: 'SCHEDULED' | 'CANCELLED';
  service: { name: string; tourType: 'DAY' | 'PACKAGE'; durationDays: number | null };
}

function toDeparture(row: DepartureRow, timezone: string, closedByPackage = false): Departure {
  const local = toLocal(row.startsAt, timezone);
  return {
    id: row.id,
    serviceId: row.serviceId,
    serviceName: row.service.name,
    startsAt: row.startsAt.toISOString(),
    localDate: local.date,
    localTime: local.time,
    capacity: row.capacity,
    seatsTaken: row.seatsTaken,
    seatsLeft: row.capacity - row.seatsTaken,
    isPrivate: row.isPrivate,
    periodName: row.periodName,
    status: row.status,
    closedByPackage,
  };
}

/**
 * Departures with whether a private package of the same tour closes them (ADR-0014 decision 5),
 * worked out in one query.
 */
async function toDepartures(
  db: PrismaClient,
  organization: OrganizationContext,
  rows: readonly DepartureRow[],
): Promise<Departure[]> {
  const windows = await packageWindows(
    db,
    organization.id,
    rows.filter((row) => row.status === 'SCHEDULED'),
  );
  return rows.map((row) =>
    toDeparture(row, organization.timezone, windows.get(row.id)?.held ?? false),
  );
}

/**
 * The start times a schedule uses (ADR-0014): the chosen departure periods of a tour that has
 * them, named as the tour names them, or the start times given for a tour without periods.
 */
function scheduleTimes(
  storedPeriods: unknown,
  input: Pick<z.output<typeof createDeparturesRequestSchema>, 'times' | 'periods'>,
): { time: string; periodName: string | null }[] {
  const periods = z.array(departurePeriodSchema).parse(storedPeriods);
  if (periods.length === 0) {
    if (!input.times) {
      throw new DomainError(
        'BAD_REQUEST',
        'This tour has no departure periods. Enter start times.',
      );
    }
    return input.times.map((time) => ({ time, periodName: null }));
  }
  if (!input.periods) {
    throw new DomainError(
      'BAD_REQUEST',
      `This tour is scheduled by departure period: ${periods.map((p) => p.name).join(', ')}.`,
    );
  }
  return input.periods.map((name) => {
    const period = periods.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!period) {
      throw new DomainError('BAD_REQUEST', `This tour has no departure period called "${name}".`);
    }
    return { time: period.startTime, periodName: period.name };
  });
}

const NOT_FOUND = 'Departure not found';

/**
 * Creates the departures a schedule describes. Starts in the past and starts the service already
 * has are skipped and counted. A local time the clocks skip or repeat refuses the whole request,
 * so nothing is guessed. Archived services get no new departures.
 */
export async function createDepartures(
  db: PrismaClient,
  organization: OrganizationContext,
  input: z.output<typeof createDeparturesRequestSchema>,
): Promise<{ departures: Departure[]; skippedExisting: number; skippedPast: number }> {
  const service = await db.service.findFirst({
    where: { id: input.serviceId, organizationId: organization.id },
    select: { id: true, status: true, defaultCapacity: true, departurePeriods: true },
  });
  if (!service) throw new DomainError('NOT_FOUND', 'Service not found');
  if (service.status === 'ARCHIVED') {
    throw new DomainError('CONFLICT', 'This service is archived. Publish it again to schedule it.');
  }

  const times = scheduleTimes(service.departurePeriods, input);
  const starts: { startsAt: Date; periodName: string | null }[] = [];
  for (const date of datesBetween(input.startDate, input.endDate)) {
    if (!input.weekdays.includes(weekdayOf(date))) continue;
    for (const { time, periodName } of times) {
      try {
        starts.push({ startsAt: fromLocal(date, time, organization.timezone), periodName });
      } catch (err) {
        if (err instanceof LocalTimeError) throw new DomainError('BAD_REQUEST', err.message);
        throw err;
      }
    }
  }
  const latest = new Date(Date.now() + SCHEDULE_AHEAD_MAX_DAYS * 86400000);
  if (starts.some((start) => start.startsAt > latest)) {
    throw new DomainError(
      'BAD_REQUEST',
      `Schedule at most ${SCHEDULE_AHEAD_MAX_DAYS / 365} years ahead.`,
    );
  }
  if (starts.length > DEPARTURES_PER_REQUEST_MAX) {
    throw new DomainError(
      'BAD_REQUEST',
      `This schedule makes ${starts.length} departures. Use at most ${DEPARTURES_PER_REQUEST_MAX} at a time.`,
    );
  }
  const now = new Date();
  const upcoming = starts.filter((start) => start.startsAt > now);
  const skippedPast = starts.length - upcoming.length;
  const capacity = input.capacity ?? service.defaultCapacity;

  const created = await db.$transaction(async (tx) => {
    // One schedule at a time per service, so the upcoming count below cannot be raced past.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`departures:${service.id}`}, 0))`;
    // Re-read under a share lock: archiving waits for this schedule, or this sees it archived.
    const [current] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text FROM service WHERE id = ${service.id}::uuid FOR SHARE`;
    if (current?.status === 'ARCHIVED') {
      throw new DomainError(
        'CONFLICT',
        'This service is archived. Publish it again to schedule it.',
      );
    }
    const existing = await tx.departure.count({
      where: { serviceId: service.id, status: 'SCHEDULED', startsAt: { gt: now } },
    });
    if (existing + upcoming.length > UPCOMING_DEPARTURES_PER_SERVICE_MAX) {
      throw new DomainError(
        'CONFLICT',
        `A service can have at most ${UPCOMING_DEPARTURES_PER_SERVICE_MAX} upcoming departures. It has ${existing}.`,
      );
    }
    if (upcoming.length === 0) return [];
    // Starts the service already has meet the one-per-start index and are skipped.
    return tx.departure.createManyAndReturn({
      data: upcoming.map(({ startsAt, periodName }) => ({
        organizationId: organization.id,
        serviceId: service.id,
        startsAt,
        periodName,
        capacity,
      })),
      skipDuplicates: true,
      select: SELECT,
    });
  });

  return {
    departures: await toDepartures(
      db,
      organization,
      created.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
    ),
    skippedExisting: upcoming.length - created.length,
    skippedPast,
  };
}

/** Departures starting on the local dates `from` to `to`, earliest first. */
export async function listDepartures(
  db: PrismaClient,
  organization: OrganizationContext,
  query: z.output<typeof listDeparturesQuerySchema>,
): Promise<{ departures: Departure[]; truncated: boolean }> {
  const rows = await db.departure.findMany({
    where: {
      organizationId: organization.id,
      startsAt: localRange(query.from, query.to, organization.timezone),
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
      ...(query.status ? { status: query.status } : {}),
    },
    select: SELECT,
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: DEPARTURES_LIST_MAX + 1,
  });
  return {
    departures: await toDepartures(db, organization, rows.slice(0, DEPARTURES_LIST_MAX)),
    truncated: rows.length > DEPARTURES_LIST_MAX,
  };
}

async function load(
  db: PrismaClient,
  organization: OrganizationContext,
  departureId: string,
): Promise<DepartureRow> {
  const row = await db.departure.findFirst({
    where: { id: departureId, organizationId: organization.id },
    select: SELECT,
  });
  if (!row) throw new DomainError('NOT_FOUND', NOT_FOUND);
  return row;
}

/**
 * Changes the seats of an upcoming, scheduled, shared departure. It cannot go below the seats
 * already taken; the database check enforces the same.
 */
export async function updateDepartureCapacity(
  db: PrismaClient,
  organization: OrganizationContext,
  departureId: string,
  capacity: number,
): Promise<Departure> {
  const { count } = await db.departure.updateMany({
    where: {
      id: departureId,
      organizationId: organization.id,
      status: 'SCHEDULED',
      isPrivate: false,
      startsAt: { gt: new Date() },
      seatsTaken: { lte: capacity },
    },
    data: { capacity },
  });
  const row = await load(db, organization, departureId);
  if (count === 0) {
    if (row.status === 'CANCELLED')
      throw new DomainError('CONFLICT', 'This departure is cancelled.');
    if (row.startsAt <= new Date())
      throw new DomainError('CONFLICT', 'This departure has started.');
    if (row.isPrivate) {
      throw new DomainError(
        'CONFLICT',
        'A private booking holds this departure. Seats cannot change.',
      );
    }
    if (row.seatsTaken > capacity) {
      throw new DomainError(
        'CONFLICT',
        `${row.seatsTaken} seats are booked. Use at least ${row.seatsTaken}.`,
      );
    }
    throw new DomainError('CONFLICT', 'This departure changed meanwhile. Try again.');
  }
  const [departure] = await toDepartures(db, organization, [row]);
  return departure!;
}

/**
 * Cancels an upcoming departure with no seats taken (ADR-0004: its bookings are cancelled
 * first). Cancelling a cancelled departure changes nothing.
 */
export async function cancelDeparture(
  db: PrismaClient,
  organization: OrganizationContext,
  departureId: string,
): Promise<Departure> {
  const { count } = await db.departure.updateMany({
    where: {
      id: departureId,
      organizationId: organization.id,
      status: 'SCHEDULED',
      seatsTaken: 0,
      startsAt: { gt: new Date() },
    },
    data: { status: 'CANCELLED' },
  });
  const row = await load(db, organization, departureId);
  if (count === 0 && row.status !== 'CANCELLED') {
    if (row.startsAt <= new Date())
      throw new DomainError('CONFLICT', 'This departure has started.');
    throw new DomainError(
      'CONFLICT',
      'This departure has bookings. Cancel them first, then cancel the departure.',
    );
  }
  const [departure] = await toDepartures(db, organization, [row]);
  return departure!;
}

/**
 * Deletes an upcoming departure that never had a booking, for removing mistakes. Past ones stay
 * as a record, and so does any departure that ever had a booking: the bookings' foreign key keeps
 * it (ADR-0004 follow-up).
 */
export async function deleteDeparture(
  db: PrismaClient,
  organization: OrganizationContext,
  departureId: string,
): Promise<void> {
  let count: number;
  try {
    ({ count } = await db.departure.deleteMany({
      where: {
        id: departureId,
        organizationId: organization.id,
        seatsTaken: 0,
        startsAt: { gt: new Date() },
      },
    }));
  } catch (err) {
    // Its bookings, even cancelled ones, keep it (ON DELETE RESTRICT).
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2003') {
      throw new DomainError(
        'CONFLICT',
        'This departure has had bookings and is kept as a record. Cancel it instead.',
      );
    }
    throw err;
  }
  if (count === 0) {
    const row = await load(db, organization, departureId);
    if (row.startsAt <= new Date()) {
      throw new DomainError('CONFLICT', 'Past departures are kept as a record.');
    }
    throw new DomainError('CONFLICT', 'This departure has bookings and cannot be deleted.');
  }
}
