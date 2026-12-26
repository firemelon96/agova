import { z } from 'zod';
import { organizationPlanSchema } from './organizations';
import { reportPeriodSchema } from './reports';

// The Kumpas dashboard (ADR-0019): figures across every business, for platform operators only.
// Counts and totals only: nothing here may carry a guest's name, email, phone or notes. The
// definitions of each figure live in the API's platform module, and are summarised on each field.

/** GET /api/v1/platform/overview */
export const platformOverviewQuerySchema = z.object({
  period: reportPeriodSchema.default('30d'),
});
export type PlatformOverviewQuery = z.infer<typeof platformOverviewQuerySchema>;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime();

/** Money in one currency, in its minor units. Businesses may use different currencies. */
const moneySchema = z.object({ currency: z.string(), amount: z.number().int() });

/** A business's PayMongo account: none connected, or connected with test or live keys. */
export const platformGatewayStateSchema = z.enum(['NONE', 'TEST', 'LIVE']);
export type PlatformGatewayState = z.infer<typeof platformGatewayStateSchema>;

/**
 * How far a business has got in setting up (ADR-0019 decision 8), as it stands now: a step can go
 * back to not done, such as when its only published service is archived.
 */
export const platformSetupSchema = z.object({
  /** The owner's account email is verified: they accepted the invitation, or used Google. */
  ownerJoined: z.boolean(),
  /** At least one service is published. */
  servicePublished: z.boolean(),
  /** A booking made online was confirmed: pending, expired and cancelled ones don't count. */
  onlineBooking: z.boolean(),
});
export type PlatformSetup = z.infer<typeof platformSetupSchema>;

export const platformBusinessSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The public page's address, /b/<slug>; null when it has none. */
  slug: z.string().nullable(),
  plan: organizationPlanSchema,
  /** The owner's account email: a Kumpas account, not a guest's. */
  ownerEmail: z.string(),
  members: count,
  /** Drafts and published, archived left out: what counts against the limit. */
  services: count,
  serviceLimit: count,
  /** Bookings created in the period, by staff or online. */
  bookingsMade: count,
  /** When the business's latest booking was created, at any time; null with none. */
  lastBookingAt: instant.nullable(),
  gateway: platformGatewayStateSchema,
  websitePublished: z.boolean(),
  setup: platformSetupSchema,
  createdAt: instant,
});
export type PlatformBusiness = z.infer<typeof platformBusinessSchema>;

export const platformOverviewSchema = z.object({
  period: z.object({
    preset: reportPeriodSchema,
    /** The period is the last 7, 30 or 90 days up to `until` (now), as instants. */
    since: instant,
    until: instant,
  }),
  totals: z.object({
    businesses: count,
    byPlan: z.record(organizationPlanSchema, count),
    /** Businesses created in the period. */
    newBusinesses: count,
    /** Memberships in every business. */
    members: count,
    bookingsMade: count,
    bookingsOnline: count,
    bookingsByStaff: count,
    /** Everyone on bookings made in the period, cancelled and expired ones left out. */
    guestsBooked: count,
    /** Payments received in the period less refunds, per currency. */
    depositsReceived: z.array(moneySchema),
  }),
  /** Every business, newest first. */
  businesses: z.array(platformBusinessSchema),
});
export type PlatformOverview = z.infer<typeof platformOverviewSchema>;
