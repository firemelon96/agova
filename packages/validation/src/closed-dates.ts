import { z } from 'zod';
import { daysInRange, localDateSchema } from './departures';
import { oneLineText } from './services';

// Closed dates (ADR-0015): a tour is open every day it runs, except the dates the owner or an
// admin closes. Dates are calendar dates in the organization's timezone.

export const CLOSED_DATE_NOTE_MAX_LENGTH = 200;
/** The widest range one list request may ask for. */
export const CLOSED_DATES_RANGE_MAX_DAYS = 366;

/** The most nights one request closes (ADR-0022). */
export const CLOSE_NIGHTS_MAX = 62;

/** PUT .../services/:serviceId/closed-dates/:date: close the date; closing it again keeps it. */
export const closeDateRequestSchema = z.object({
  /** Why, for staff, such as "Typhoon". Not shown to guests. */
  note: oneLineText(CLOSED_DATE_NOTE_MAX_LENGTH).default(''),
  /** Accommodation only: also every night after `:date` up to this one (ADR-0022 decision 8). */
  through: localDateSchema.optional(),
});
export type CloseDateRequest = z.input<typeof closeDateRequestSchema>;

/** "Close nights" on an accommodation's page (board StayService). */
export const closeNightsFormSchema = z
  .object({
    firstNight: z.string().min(1, 'Pick the first night.').pipe(localDateSchema),
    lastNight: z.string().min(1, 'Pick the last night.').pipe(localDateSchema),
    note: oneLineText(CLOSED_DATE_NOTE_MAX_LENGTH),
  })
  .superRefine(({ firstNight, lastNight }, ctx) => {
    const nights = daysInRange(firstNight, lastNight);
    if (nights >= 1 && nights <= CLOSE_NIGHTS_MAX) return;
    ctx.addIssue({
      code: 'custom',
      path: ['lastNight'],
      message:
        nights < 1
          ? 'The last night is on or after the first.'
          : `Close at most ${CLOSE_NIGHTS_MAX} nights at once.`,
    });
  });
export type CloseNightsFormValues = z.input<typeof closeNightsFormSchema>;
export type CloseNightsFormOutput = z.output<typeof closeNightsFormSchema>;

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
