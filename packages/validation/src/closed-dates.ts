import { z } from 'zod';
import { daysInRange, localDateSchema } from './departures';
import { oneLineText } from './services';

// Closed dates (ADR-0015): a tour is open every day it runs, except the dates the owner or an
// admin closes. Dates are calendar dates in the organization's timezone.

export const CLOSED_DATE_NOTE_MAX_LENGTH = 200;
/** The widest range one list request may ask for. */
export const CLOSED_DATES_RANGE_MAX_DAYS = 366;

/** PUT .../services/:serviceId/closed-dates/:date: close the date; closing it again keeps it. */
export const closeDateRequestSchema = z.object({
  /** Why, for staff, such as "Typhoon". Not shown to guests. */
  note: oneLineText(CLOSED_DATE_NOTE_MAX_LENGTH).default(''),
});
export type CloseDateRequest = z.input<typeof closeDateRequestSchema>;

/** GET .../services/:serviceId/closed-dates?from=&to=: local dates, both included. */
export const listClosedDatesQuerySchema = z
  .object({ from: localDateSchema, to: localDateSchema })
  .superRefine(({ from, to }, ctx) => {
    const days = daysInRange(from, to);
    if (days < 1)
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'End on or after the start date.' });
    else if (days > CLOSED_DATES_RANGE_MAX_DAYS)
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Use at most ${CLOSED_DATES_RANGE_MAX_DAYS} days.`,
      });
  });
export type ListClosedDatesQuery = z.input<typeof listClosedDatesQuerySchema>;

export const closedDateSchema = z.object({
  date: localDateSchema,
  note: z.string(),
});
export type ClosedDate = z.infer<typeof closedDateSchema>;

/** GET .../closed-dates, by date. */
export const closedDatesResponseSchema = z.object({ closedDates: z.array(closedDateSchema) });
export type ClosedDatesResponse = z.infer<typeof closedDatesResponseSchema>;

/** PUT .../closed-dates/:date */
export const closedDateResponseSchema = z.object({ closedDate: closedDateSchema });
export type ClosedDateResponse = z.infer<typeof closedDateResponseSchema>;
