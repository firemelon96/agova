import { z } from 'zod';
import { bookingIdSchema, bookingSourceSchema, bookingStatusSchema } from './bookings';
import { departureIdSchema, localDateSchema, localTimeSchema } from './departures';
import { serviceIdSchema, serviceKindSchema } from './services';

// Basic dashboard reporting (ADR-0016). Shapes only: the definitions of each figure live in the
// API's reports module, and are summarised on each field.

/** The reporting periods offered: the last 7, 30 or 90 days, ending today. */
export const reportPeriodSchema = z.enum(['7d', '30d', '90d']);
export type ReportPeriod = z.infer<typeof reportPeriodSchema>;

/** GET /api/v1/organizations/:organizationId/reports/overview */
export const overviewReportQuerySchema = z.object({
  period: reportPeriodSchema.default('30d'),
});
export type OverviewReportQuery = z.infer<typeof overviewReportQuerySchema>;

/** How many services, departures and bookings the Overview's lists show. */
export const OVERVIEW_LIST_MAX = 5;
/** Upcoming figures cover today and the 6 days after it. */
export const UPCOMING_DAYS = 7;

const count = z.number().int().nonnegative();
/** Minor units of the organization's currency. */
const amount = z.number().int();

export const overviewReportSchema = z.object({
  period: z.object({
    preset: reportPeriodSchema,
    /** First and last local dates of the period, inclusive; `to` is today. */
    from: localDateSchema,
    to: localDateSchema,
    timezone: z.string(),
  }),
  currency: z.string(),
  /** Bookings created in the period, by staff or online. */
  bookingsMade: count,
  /** The same bookings, by their status now. */
  byStatus: z.record(bookingStatusSchema, count),
  pending: z.object({
    /** Requests waiting for the business's answer, still within their reply time. */
    requestsToAnswer: count,
    /** Pending bookings still in their payment hold, requests waiting for an answer left out. */
    depositsDue: count,
  }),
  upcoming: z.object({
    /** Last local date counted (today + 6). */
    until: localDateSchema,
    /** Confirmed bookings on scheduled departures from now to the end of `until`. */
    bookings: count,
    /** Everyone on those bookings: adults, children and infants. */
    guests: count,
  }),
  /** Bookings made in the period per service, cancelled and expired left out; most first. */
  popularServices: z.array(
    z.object({
      serviceId: serviceIdSchema,
      name: z.string(),
      bookings: count,
      /** Revenue received in the period for this service's bookings; only with `revenue:view`. */
      revenueAmount: amount.optional(),
    }),
  ),
  /** Scheduled departures with pending or confirmed bookings, from now to the end of `until`. */
  nextDepartures: z.array(
    z.object({
      departureId: departureIdSchema,
      serviceId: serviceIdSchema,
      serviceName: z.string(),
      /** A transfer's private trip is the whole vehicle (ADR-0020). */
      serviceKind: serviceKindSchema,
      startsAt: z.iso.datetime(),
      localDate: localDateSchema,
      localTime: localTimeSchema,
      periodName: z.string().nullable(),
      isPrivate: z.boolean(),
      guests: count,
      capacity: count,
      seatsLeft: count,
    }),
  ),
  /** The newest bookings, whenever they were made. */
  recentBookings: z.array(
    z.object({
      id: bookingIdSchema,
      reference: z.string(),
      guestName: z.string(),
      source: bookingSourceSchema,
      status: bookingStatusSchema,
      createdAt: z.iso.datetime(),
      serviceName: z.string(),
      /** A transfer's private trip is the whole vehicle (ADR-0020). */
      serviceKind: serviceKindSchema,
      startsAt: z.iso.datetime(),
      localDate: localDateSchema,
      localTime: localTimeSchema,
      periodName: z.string().nullable(),
      adults: count,
      children: count,
      infants: count,
      isPrivate: z.boolean(),
      totalAmount: amount,
      /**
       * A rental booking's items and return (ADR-0021 task 8); null on tours and transfers. Its
       * pick-up is startsAt, localDate and localTime; guests are counted as adults.
       */
      rental: z
        .object({ count: z.int(), returnDate: localDateSchema, returnTime: localTimeSchema })
        .nullable(),
      /** A stay's rooms and nights (ADR-0022); null on anything else. */
      stay: z
        .object({ rooms: z.int(), checkIn: localDateSchema, checkOut: localDateSchema })
        .nullable(),
    }),
  ),
  /**
   * Money received in the period (ADR-0016 decision 1): successful, not voided payments less
   * successful, not voided refunds, by when the money changed hands. Only with `revenue:view`.
   */
  revenue: z
    .object({
      receivedAmount: amount,
      refundedAmount: amount,
      netAmount: amount,
    })
    .optional(),
});
export type OverviewReport = z.infer<typeof overviewReportSchema>;
