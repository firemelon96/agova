import { z } from 'zod';
import { imageSchema } from './images';
import { organizationPlanSchema } from './organizations';
import { multiLineText, oneLineText } from './services';

// A business's website from a preset (ADR-0017). Owners and admins fill in a preset's fixed
// sections; there is no custom HTML, CSS or script, and every text is shown as text. Contact
// details and policies come from the "Public page" settings, and trips are read live, so the
// content holds only what is not stored elsewhere. The API refuses anything this schema does not
// accept.

/** The presets a website can use. One in the first release (ADR-0017 decision 3). */
export const websitePresetSchema = z.enum(['coast']);
export type WebsitePreset = z.infer<typeof websitePresetSchema>;

/** Brand colours from a palette the pages can show with readable text. */
export const websiteBrandColourSchema = z.enum([
  'lagoon',
  'ocean',
  'forest',
  'sunset',
  'coral',
  'charcoal',
]);
export type WebsiteBrandColour = z.infer<typeof websiteBrandColourSchema>;

/**
 * Each brand colour's base: backgrounds and buttons with white text, which reads on it (WCAG AA),
 * and headings on white. Shared by the website and the business's emails to its guests.
 */
export const WEBSITE_BRAND_COLOUR_BASE: Record<WebsiteBrandColour, string> = {
  lagoon: '#0f766e',
  ocean: '#1d4ed8',
  forest: '#15803d',
  sunset: '#c2410c',
  coral: '#be123c',
  charcoal: '#334155',
};

/** Font pairings for headings and text. */
export const websiteFontPairingSchema = z.enum(['modern', 'classic']);
export type WebsiteFontPairing = z.infer<typeof websiteFontPairingSchema>;

export const WEBSITE_HEADLINE_MAX_LENGTH = 80;
export const WEBSITE_TAGLINE_MAX_LENGTH = 160;
export const WEBSITE_ABOUT_MAX_LENGTH = 3000;
export const WEBSITE_QUOTE_MAX_LENGTH = 500;
export const WEBSITE_QUOTE_NAME_MAX_LENGTH = 80;
export const WEBSITE_QUOTE_DETAIL_MAX_LENGTH = 80;
export const WEBSITE_MAX_QUOTES = 6;
export const WEBSITE_QUESTION_MAX_LENGTH = 200;
export const WEBSITE_ANSWER_MAX_LENGTH = 1000;
export const WEBSITE_MAX_QUESTIONS = 12;
export const WEBSITE_PHOTO_ALT_MAX_LENGTH = 150;

function required(schema: z.ZodType<string, string>, message: string) {
  return schema.refine((value) => value.length > 0, message);
}

/** A quote the business enters and shows as its own ("what guests say"). */
export const websiteQuoteSchema = z
  .object({
    quote: required(multiLineText(WEBSITE_QUOTE_MAX_LENGTH), 'Enter the quote.'),
    name: required(oneLineText(WEBSITE_QUOTE_NAME_MAX_LENGTH), 'Enter who said it.'),
    /** Optional, such as "Manila, March 2026"; empty when not shown. */
    detail: oneLineText(WEBSITE_QUOTE_DETAIL_MAX_LENGTH),
  })
  .strict();

export const websiteQuestionSchema = z
  .object({
    question: required(oneLineText(WEBSITE_QUESTION_MAX_LENGTH), 'Enter the question.'),
    answer: required(multiLineText(WEBSITE_ANSWER_MAX_LENGTH), 'Enter the answer.'),
  })
  .strict();

/** A section that can be turned on or off; its content is kept while it is off. */
const toggle = { enabled: z.boolean() };

/** The "coast" preset: its sections, in the order the page shows them. */
export const websiteContentSchema = z
  .object({
    preset: z.literal('coast'),
    brandColour: websiteBrandColourSchema,
    fontPairing: websiteFontPairingSchema,
    /** Always shown. */
    cover: z
      .object({
        headline: required(oneLineText(WEBSITE_HEADLINE_MAX_LENGTH), 'Enter a headline.'),
        /** Empty when not shown. */
        tagline: oneLineText(WEBSITE_TAGLINE_MAX_LENGTH),
      })
      .strict(),
    about: z
      .object({
        ...toggle,
        body: multiLineText(WEBSITE_ABOUT_MAX_LENGTH),
        /** What the about photo shows, for screen readers; empty when it has none. Content saved
         * before photos had none, hence the default. */
        photoAlt: oneLineText(WEBSITE_PHOTO_ALT_MAX_LENGTH).default(''),
      })
      .strict(),
    /** The business's published trips, read live. */
    trips: z.object(toggle).strict(),
    quotes: z
      .object({
        ...toggle,
        items: z
          .array(websiteQuoteSchema)
          .max(WEBSITE_MAX_QUOTES, `Add at most ${WEBSITE_MAX_QUOTES} quotes.`),
      })
      .strict(),
    faq: z
      .object({
        ...toggle,
        items: z
          .array(websiteQuestionSchema)
          .max(WEBSITE_MAX_QUESTIONS, `Add at most ${WEBSITE_MAX_QUESTIONS} questions.`),
      })
      .strict(),
    /** The cancellation policy and what to bring, from the "Public page" settings. */
    policies: z.object(toggle).strict(),
    /** Contact details and the map link, from the "Public page" settings. */
    contact: z.object(toggle).strict(),
  })
  .strict();
export type WebsiteContent = z.infer<typeof websiteContentSchema>;

/**
 * A first draft for a business that has none: its name as the headline and its public page
 * description as the about text, every section on.
 */
export function defaultWebsiteContent(name: string, description: string | null): WebsiteContent {
  return {
    preset: 'coast',
    brandColour: 'lagoon',
    fontPairing: 'modern',
    cover: { headline: name.trim().slice(0, WEBSITE_HEADLINE_MAX_LENGTH).trim(), tagline: '' },
    about: {
      enabled: true,
      body: (description ?? '').slice(0, WEBSITE_ABOUT_MAX_LENGTH),
      photoAlt: '',
    },
    trips: { enabled: true },
    quotes: { enabled: true, items: [] },
    faq: { enabled: true, items: [] },
    policies: { enabled: true },
    contact: { enabled: true },
  };
}

/** PUT /api/v1/organizations/:organizationId/website/draft */
export const saveWebsiteDraftRequestSchema = websiteContentSchema;
export type SaveWebsiteDraftRequest = z.input<typeof saveWebsiteDraftRequestSchema>;

/**
 * The website's pictures (ADR-0018 decision 8): the logo beside the business name in the site's
 * header, the cover photo behind the headline, the photo beside the about text.
 */
export const websiteImageSlotSchema = z.enum(['logo', 'cover', 'about']);
export type WebsiteImageSlot = z.infer<typeof websiteImageSlotSchema>;

/** One copy's pictures; null where there is none. */
export const websiteImagesSchema = z.object({
  logo: imageSchema.nullable(),
  cover: imageSchema.nullable(),
  about: imageSchema.nullable(),
});
export type WebsiteImages = z.infer<typeof websiteImagesSchema>;

export const NO_WEBSITE_IMAGES: WebsiteImages = { logo: null, cover: null, about: null };

/**
 * GET /api/v1/organizations/:organizationId/website, and the answer to every change, including
 * PUT and DELETE .../website/images/:slot (a picture into, or out of, the draft).
 */
export const websiteResponseSchema = z.object({
  plan: organizationPlanSchema,
  /** Where the published site shows, `/b/<slug>`; null while the business has no address. */
  link: z.string().nullable(),
  draft: websiteContentSchema,
  /** The draft's pictures. */
  draftImages: websiteImagesSchema,
  /** Whether the published copy is showing now (also false on the "Booking page" plan). */
  live: z.boolean(),
  /**
   * The logo guests see now: the published copy's, while the site is live; else null. The
   * signed-in app shows it as the business's mark and tab icon.
   */
  liveLogo: imageSchema.nullable(),
  /** When the draft was last published; null if never. */
  publishedAt: z.iso.datetime().nullable(),
  /** Whether the draft, its text or its pictures, differs from the published copy. */
  unpublishedChanges: z.boolean(),
});
export type WebsiteResponse = z.infer<typeof websiteResponseSchema>;

/** GET /api/v1/public/organizations/:slug/website: the published site, or null when none shows. */
export const publicWebsiteResponseSchema = z.object({
  website: z
    .object({
      content: websiteContentSchema,
      images: websiteImagesSchema,
      publishedAt: z.iso.datetime(),
    })
    .nullable(),
});
export type PublicWebsiteResponse = z.infer<typeof publicWebsiteResponseSchema>;
