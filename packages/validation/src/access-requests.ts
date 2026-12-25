import { z } from 'zod';
import { guestEmailSchema, guestPhoneSchema } from './bookings';
import { organizationPlanSchema, organizationSlugSchema } from './organizations';
import { oneLineText } from './services';

// "Request access" on the marketing site (owner decision, 2026-12-25): what Kumpas needs to set up
// a pilot business. The API emails it to Kumpas and stores nothing. Never passwords or PayMongo
// keys: the business adds its keys itself, once signed in.

export const ACCESS_REQUEST_NAME_MAX_LENGTH = 100;
export const ACCESS_REQUEST_TOWN_MAX_LENGTH = 100;
export const ACCESS_REQUEST_WEBSITE_MAX_LENGTH = 200;

export const ACCESS_REQUEST_OFFERS = {
  ISLAND_HOPPING: 'Island hopping',
  DIVING: 'Diving',
  LAND_TOURS: 'Land tours',
  PACKAGES: 'Packages',
  OTHER: 'Something else',
} as const;
export type AccessRequestOffer = keyof typeof ACCESS_REQUEST_OFFERS;
const offerSchema = z.enum(Object.keys(ACCESS_REQUEST_OFFERS) as [AccessRequestOffer]);

/** POST /api/v1/access-requests, and the form itself. */
export const accessRequestSchema = z
  .object({
    plan: organizationPlanSchema,
    fullName: oneLineText(ACCESS_REQUEST_NAME_MAX_LENGTH).min(1, 'Enter your name.'),
    phone: guestPhoneSchema,
    email: guestEmailSchema,
    businessName: oneLineText(ACCESS_REQUEST_NAME_MAX_LENGTH).min(1, "Enter your business's name."),
    /** The address they would like; the Kumpas team checks whether it is free. */
    slug: organizationSlugSchema,
    town: oneLineText(ACCESS_REQUEST_TOWN_MAX_LENGTH).min(1, 'Enter your town or city.'),
    website: oneLineText(ACCESS_REQUEST_WEBSITE_MAX_LENGTH),
    offers: z.array(offerSchema).max(Object.keys(ACCESS_REQUEST_OFFERS).length),
    paymongo: z.enum(['YES', 'NOT_YET'], 'Choose one.'),
    consent: z.literal(true, 'Tick this so we may set up your account.'),
  })
  .strict();
export type AccessRequest = z.infer<typeof accessRequestSchema>;
