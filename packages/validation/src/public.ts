import { z } from 'zod';
import { daysInRange, departureIdSchema, localDateSchema, localTimeSchema } from './departures';
import { confirmationModeSchema, feeCollectionSchema, serviceIdSchema } from './services';

// The public booking page (ADR-0004 slice 2): what anyone with the link may read, without an
// account. Only what a guest needs: no statuses, seat counts taken, staff or timestamps.

/** Longest date range one public departures request may cover, in days. */
export const PUBLIC_DEPARTURE_RANGE_MAX_DAYS = 31;
/** Most departures one public response returns; `truncated` says when there were more. */
export const PUBLIC_DEPARTURES_LIST_MAX = 500;

export const publicServiceSchema = z.object({
  id: serviceIdSchema,
  name: z.string(),
  description: z.string(),
  /** ON_REQUEST services are listed but not bookable online yet (owner decision, 2026-12-07). */
  confirmationMode: confirmationModeSchema,
  durationMinutes: z.int(),
  adultPrice: z.int(),
  childPrice: z.int().nullable(),
  infantPrice: z.int().nullable(),
  privatePrice: z.int().nullable(),
  fees: z.array(z.object({ name: z.string(), amount: z.int(), collection: feeCollectionSchema })),
});
export type PublicService = z.infer<typeof publicServiceSchema>;

export const publicOrganizationSchema = z.object({
  slug: z.string(),
  name: z.string(),
  timezone: z.string(),
  currency: z.string(),
});
export type PublicOrganization = z.infer<typeof publicOrganizationSchema>;

/** GET /api/v1/public/organizations/:slug: the business and its published services, by name. */
export const publicCatalogResponseSchema = z.object({
  organization: publicOrganizationSchema,
  services: z.array(publicServiceSchema),
});
export type PublicCatalogResponse = z.infer<typeof publicCatalogResponseSchema>;

/** GET /api/v1/public/organizations/:slug/departures */
export const publicDeparturesQuerySchema = z
  .object({
    from: localDateSchema,
    to: localDateSchema,
    serviceId: serviceIdSchema.optional(),
  })
  .superRefine(({ from, to }, ctx) => {
    const days = daysInRange(from, to);
    if (days < 1)
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'End on or after the start date.' });
    else if (days > PUBLIC_DEPARTURE_RANGE_MAX_DAYS)
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Use at most ${PUBLIC_DEPARTURE_RANGE_MAX_DAYS} days.`,
      });
  });
export type PublicDeparturesQuery = z.input<typeof publicDeparturesQuerySchema>;

/** An upcoming departure open to guests: scheduled, not started, not taken by a private group. */
export const publicDepartureSchema = z.object({
  id: departureIdSchema,
  serviceId: serviceIdSchema,
  startsAt: z.iso.datetime({ offset: true }),
  localDate: localDateSchema,
  localTime: localTimeSchema,
  /**
   * 0 when full: full departures are listed so guests see the day's times. The capacity is not
   * sent, so seats sold cannot be worked out; when a private trip is possible, every seat is free.
   */
  seatsLeft: z.int(),
  /** The service offers a private trip and no seat is taken yet. */
  privateAvailable: z.boolean(),
});
export type PublicDeparture = z.infer<typeof publicDepartureSchema>;

export const publicDeparturesResponseSchema = z.object({
  departures: z.array(publicDepartureSchema),
  truncated: z.boolean(),
});
export type PublicDeparturesResponse = z.infer<typeof publicDeparturesResponseSchema>;
