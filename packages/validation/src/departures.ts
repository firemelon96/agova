import { z } from 'zod';
import {
  CAPACITY_MAX,
  DEPARTURE_PERIODS_MAX,
  departurePeriodSchema,
  serviceIdSchema,
  serviceKindSchema,
} from './services';

// Departures (ADR-0004, booking slice 1): dated trips of a service. Dates and times are the
// organization's local wall-clock time; the API stores UTC instants.

/** Longest date range one schedule request or one list request may cover, in days. */
export const DEPARTURE_RANGE_MAX_DAYS = 92;
/** Most departures one schedule request may create. */
export const DEPARTURES_PER_REQUEST_MAX = 500;
/** Most upcoming scheduled departures one service may have. */
export const UPCOMING_DEPARTURES_PER_SERVICE_MAX = 2000;
/** Most departures one list response returns; `truncated` says when there were more. */
export const DEPARTURES_LIST_MAX = 1000;
/** How far ahead departures may be scheduled, in days (two years). */
export const SCHEDULE_AHEAD_MAX_DAYS = 730;
/** Most start times per day in one schedule. */
export const DEPARTURE_TIMES_MAX = 12;

export const departureIdSchema = z.uuid();
export const departureStatusSchema = z.enum(['SCHEDULED', 'CANCELLED']);
export type DepartureStatus = z.infer<typeof departureStatusSchema>;

function isCalendarDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** A calendar date, YYYY-MM-DD. */
export const localDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-12-24.')
  .refine(isCalendarDate, 'This date does not exist.');

/** A 24-hour wall-clock time, HH:MM. */
export const localTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 08:00.');

/** Days between two calendar dates, counting both: the same date is 1. */
export function daysInRange(from: string, to: string): number {
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1
  );
}

const rangeMessage = `Use at most ${DEPARTURE_RANGE_MAX_DAYS} days.`;

/**
 * POST /api/v1/organizations/:organizationId/departures: one departure, or a schedule. Every
 * listed weekday from `startDate` to `endDate`, in the organization's timezone, at each of the
 * tour's chosen `periods` (by name) or, for a tour without periods, at each of `times`
 * (ADR-0014). Starts in the past, and starts the service already has, are skipped and counted.
 */
export const createDeparturesRequestSchema = z
  .object({
    serviceId: serviceIdSchema,
    startDate: localDateSchema,
    /** Defaults to `startDate`: a single day. */
    endDate: localDateSchema.optional(),
    /** ISO weekdays, 1 Monday to 7 Sunday. Defaults to every day. */
    weekdays: z
      .array(z.int().min(1).max(7))
      .min(1, 'Pick at least one day.')
      .max(7)
      .default([1, 2, 3, 4, 5, 6, 7])
      .transform((days) => [...new Set(days)].sort()),
    /** For a tour without departure periods. */
    times: z
      .array(localTimeSchema)
      .min(1, 'Add at least one start time.')
      .max(DEPARTURE_TIMES_MAX, `Use at most ${DEPARTURE_TIMES_MAX} start times.`)
      .transform((times) => [...new Set(times)].sort())
      .optional(),
    /** For a tour with departure periods: the names of the ones to schedule. */
    periods: z
      .array(departurePeriodSchema.shape.name)
      .min(1, 'Pick at least one departure period.')
      .max(DEPARTURE_PERIODS_MAX)
      .transform((names) => [...new Set(names)])
      .optional(),
    /** Seats on each departure. Defaults to the service's seats per departure. */
    capacity: z
      .int('Enter a whole number.')
      .min(1, 'Use at least 1 seat.')
      .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} seats.`)
      .optional(),
  })
  .transform(({ endDate, ...rest }) => ({ ...rest, endDate: endDate ?? rest.startDate }))
  .superRefine(({ startDate, endDate, times, periods }, ctx) => {
    if ((times === undefined) === (periods === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['times'],
        message: 'Give either departure periods or start times.',
      });
    }
    const days = daysInRange(startDate, endDate);
    if (days < 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'End on or after the start date.',
      });
    } else if (days > DEPARTURE_RANGE_MAX_DAYS) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: rangeMessage });
    }
  });
export type CreateDeparturesRequest = z.input<typeof createDeparturesRequestSchema>;

export const departureSchema = z.object({
  /**
   * Null: an open date of a tour with no departure row yet (ADR-0015). It has the tour's default
   * seats and none taken; booking it, or changing its seats, creates the departure.
   */
  id: departureIdSchema.nullable(),
  serviceId: serviceIdSchema,
  serviceName: z.string(),
  /** A transfer's private trip is the whole vehicle (ADR-0020). */
  serviceKind: serviceKindSchema,
  /** UTC, with a Z, so starts compare as strings. */
  startsAt: z.iso.datetime(),
  /** The start in the organization's timezone. */
  localDate: localDateSchema,
  localTime: localTimeSchema,
  capacity: z.int(),
  seatsTaken: z.int(),
  seatsLeft: z.int(),
  isPrivate: z.boolean(),
  /** The tour's departure period it was scheduled for, as named then (ADR-0014). */
  periodName: z.string().nullable(),
  status: departureStatusSchema,
  /**
   * A private package of the same tour holds a departure overlapping this one (ADR-0014
   * decision 5): nothing can be booked on it until that booking ends.
   */
  closedByPackage: z.boolean(),
  /**
   * The business closed its start date for the tour, or the tour does not run on that weekday
   * (ADR-0015): no new bookings. A departure already booked there stays and is listed.
   */
  dateClosed: z.boolean(),
});
export type Departure = z.infer<typeof departureSchema>;

export const createDeparturesResponseSchema = z.object({
  departures: z.array(departureSchema),
  /** Starts the service already had. */
  skippedExisting: z.int(),
  /** Starts that had already passed. */
  skippedPast: z.int(),
});
export type CreateDeparturesResponse = z.infer<typeof createDeparturesResponseSchema>;

/**
 * GET .../departures?from=&to=[&serviceId=][&status=]: local dates, both included. Lists the
 * departures there are and, from now on, the open dates of tours not archived (`id` null,
 * ADR-0015); a cancelled departure keeps its start from being offered again.
 */
export const listDeparturesQuerySchema = z
  .object({
    from: localDateSchema,
    to: localDateSchema,
    serviceId: serviceIdSchema.optional(),
    status: departureStatusSchema.optional(),
  })
  .superRefine(({ from, to }, ctx) => {
    const days = daysInRange(from, to);
    if (days < 1)
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'End on or after the start date.' });
    else if (days > DEPARTURE_RANGE_MAX_DAYS)
      ctx.addIssue({ code: 'custom', path: ['to'], message: rangeMessage });
  });
export type ListDeparturesQuery = z.input<typeof listDeparturesQuerySchema>;

/**
 * A tour's start on an open date (ADR-0015): the service and the start, UTC with a Z, as the
 * departure lists send it. Booking it, or setting its seats, creates its departure.
 */
export const departureStartSchema = z.strictObject({
  serviceId: serviceIdSchema,
  startsAt: z.iso.datetime('Use the start as the departure list sends it.'),
});
export type DepartureStart = z.infer<typeof departureStartSchema>;

export const PICK_DEPARTURE_MESSAGE = 'Pick a departure.';

/**
 * A booking names either a departure there is (`departureId`) or a start of a tour (`start`),
 * never both (ADR-0015).
 */
export function checkOneDeparture(
  value: { departureId?: string | undefined; start?: DepartureStart | undefined },
  ctx: z.RefinementCtx,
): void {
  if ((value.departureId === undefined) === (value.start === undefined)) {
    ctx.addIssue({ code: 'custom', path: ['departureId'], message: PICK_DEPARTURE_MESSAGE });
  }
}

/**
 * A departure as a form or a link names it: its id, or for an open date without a departure
 * `serviceId@startsAt` (ADR-0015).
 */
export function departureKey(d: {
  id: string | null;
  serviceId: string;
  startsAt: string;
}): string {
  return d.id ?? `${d.serviceId}@${d.startsAt}`;
}

/** A departure key (departureKey) read back into what a booking names. */
export const departureKeySchema = z
  .string()
  .trim()
  .min(1, PICK_DEPARTURE_MESSAGE)
  .transform(
    (
      key,
      ctx,
    ):
      | { departureId: string; start?: undefined }
      | { start: DepartureStart; departureId?: undefined } => {
      const at = key.indexOf('@');
      if (at === -1) {
        const id = departureIdSchema.safeParse(key);
        if (id.success) return { departureId: id.data };
      } else {
        const start = departureStartSchema.safeParse({
          serviceId: key.slice(0, at),
          startsAt: key.slice(at + 1),
        });
        if (start.success) return { start: start.data };
      }
      ctx.addIssue({ code: 'custom', message: PICK_DEPARTURE_MESSAGE });
      return z.NEVER;
    },
  );

/**
 * PUT .../departures/by-start: sets the seats of a tour's start, creating its departure when
 * there is none (ADR-0015 decision 4). Otherwise as PATCH .../departures/:departureId.
 */
export const setStartCapacityRequestSchema = departureStartSchema.extend({
  capacity: z
    .int('Enter a whole number.')
    .min(1, 'Use at least 1 seat.')
    .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} seats.`),
});
export type SetStartCapacityRequest = z.input<typeof setStartCapacityRequestSchema>;

export const departuresResponseSchema = z.object({
  departures: z.array(departureSchema),
  /** True when more than DEPARTURES_LIST_MAX matched; narrow the range or pick a service. */
  truncated: z.boolean(),
});
export type DeparturesResponse = z.infer<typeof departuresResponseSchema>;

/** PATCH .../departures/:departureId */
export const updateDepartureRequestSchema = z.object({
  capacity: z
    .int('Enter a whole number.')
    .min(1, 'Use at least 1 seat.')
    .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} seats.`),
});
export type UpdateDepartureRequest = z.input<typeof updateDepartureRequestSchema>;

/** PATCH, POST .../cancel */
export const departureResponseSchema = z.object({ departure: departureSchema });
export type DepartureResponse = z.infer<typeof departureResponseSchema>;
