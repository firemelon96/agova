import { z } from 'zod';
import {
  createDeparturesRequestSchema,
  type CreateDeparturesRequest,
  DEPARTURE_TIMES_MAX,
  localDateSchema,
  localTimeSchema,
} from './departures';
import { CAPACITY_MAX } from './services';

// Form schemas for the departure pages. Date and time inputs give YYYY-MM-DD and HH:MM; these
// schemas turn the form into the API's request. The API checks everything again and decides.

export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/**
 * The schedule form on a service's page. Its output is the body of POST .../departures. A tour
 * with departure periods picks from them (`usesPeriods`); one without enters start times.
 */
export function departureScheduleFormSchema(serviceId: string, usesPeriods = false) {
  return z
    .object({
      startDate: z.string().min(1, 'Pick the first date.').pipe(localDateSchema),
      endDate: z
        .string()
        .refine(
          (value) => value === '' || localDateSchema.safeParse(value).success,
          'Use a date such as 2026-12-24.',
        ),
      weekdays: z.array(z.int().min(1).max(7)).min(1, 'Pick at least one day.'),
      times: usesPeriods
        ? z.array(z.object({ value: z.string() }))
        : z
            .array(z.object({ value: z.string().min(1, 'Enter a time.').pipe(localTimeSchema) }))
            .min(1, 'Add at least one start time.')
            .max(DEPARTURE_TIMES_MAX, `Use at most ${DEPARTURE_TIMES_MAX} start times.`),
      periods: usesPeriods
        ? z.array(z.string()).min(1, 'Pick at least one departure period.')
        : z.array(z.string()),
      /** Empty: the service's seats per departure. */
      capacity: z
        .string()
        .trim()
        .refine((value) => /^\d{0,4}$/.test(value), 'Enter a whole number.')
        .transform((value) => (value === '' ? undefined : Number(value)))
        .pipe(
          z
            .int()
            .min(1, 'Use at least 1 seat.')
            .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} seats.`)
            .optional(),
        ),
    })
    .transform(
      ({ startDate, endDate, weekdays, times, periods, capacity }): CreateDeparturesRequest => ({
        serviceId,
        startDate,
        ...(endDate === '' ? {} : { endDate }),
        weekdays,
        ...(usesPeriods ? { periods } : { times: times.map((t) => t.value) }),
        ...(capacity === undefined ? {} : { capacity }),
      }),
    )
    .pipe(createDeparturesRequestSchema);
}
export type DepartureScheduleFormValues = z.input<ReturnType<typeof departureScheduleFormSchema>>;
export type DepartureScheduleFormOutput = z.output<ReturnType<typeof departureScheduleFormSchema>>;

/** The change-seats form of one departure. */
export const departureCapacityFormSchema = z.object({
  capacity: z
    .string()
    .trim()
    .regex(/^\d{1,4}$/, 'Enter a whole number.')
    .transform(Number)
    .pipe(
      z
        .int()
        .min(1, 'Use at least 1 seat.')
        .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} seats.`),
    ),
});
export type DepartureCapacityFormValues = z.input<typeof departureCapacityFormSchema>;
export type DepartureCapacityFormOutput = z.output<typeof departureCapacityFormSchema>;
