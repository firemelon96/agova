import {
  WEBSITE_BRAND_COLOUR_BASE,
  websiteResponseSchema,
  type WebsiteBrandColour,
  type WebsiteFontPairing,
  type WebsiteResponse,
} from '@agova/validation';
import { cache } from 'react';
import { getJson } from './organizations';

// A business's website in the web app (ADR-0017). The API decides who may read and change it;
// this reads its answer and maps the preset's choices to styles.

export type WebsiteResult =
  | ({ state: 'ok' } & WebsiteResponse)
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

/**
 * The organization's website draft and publishing state, for any member. Cached per request: the
 * signed-in app's frame, its tab icon and the website pages all read it.
 */
export const getWebsite = cache(async function getWebsite(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<WebsiteResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/website`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = websiteResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', ...parsed.data } : { state: 'unavailable' };
});

export interface BrandColour {
  label: string;
  /** Backgrounds and buttons; white text on it passes WCAG AA (4.5:1). */
  base: string;
  /** A light tint for section backgrounds; body text on it passes AA. */
  tint: string;
}

/**
 * The palette a business chooses from. Styles come only from this map, never from stored
 * content, so a site cannot carry its own CSS (ADR-0017 decision 3).
 */
export const BRAND_COLOURS: Record<WebsiteBrandColour, BrandColour> = {
  lagoon: { label: 'Lagoon', base: WEBSITE_BRAND_COLOUR_BASE.lagoon, tint: '#f0fdfa' },
  ocean: { label: 'Ocean', base: WEBSITE_BRAND_COLOUR_BASE.ocean, tint: '#eff6ff' },
  forest: { label: 'Forest', base: WEBSITE_BRAND_COLOUR_BASE.forest, tint: '#f0fdf4' },
  sunset: { label: 'Sunset', base: WEBSITE_BRAND_COLOUR_BASE.sunset, tint: '#fff7ed' },
  coral: { label: 'Coral', base: WEBSITE_BRAND_COLOUR_BASE.coral, tint: '#fff1f2' },
  charcoal: { label: 'Charcoal', base: WEBSITE_BRAND_COLOUR_BASE.charcoal, tint: '#f8fafc' },
};

export interface FontPairing {
  label: string;
  description: string;
}

export const FONT_PAIRINGS: Record<WebsiteFontPairing, FontPairing> = {
  modern: { label: 'Modern', description: 'Clean headings and text' },
  classic: { label: 'Classic', description: 'Serif headings, clean text' },
};

/** Plain words for where the website stands. */
export function websiteStatus(site: Pick<WebsiteResponse, 'live' | 'unpublishedChanges'>): {
  label: string;
  variant: 'success' | 'warning' | 'secondary';
} {
  if (!site.live) return { label: 'Not published', variant: 'secondary' };
  return site.unpublishedChanges
    ? { label: 'Published, with changes not yet published', variant: 'warning' }
    : { label: 'Published', variant: 'success' };
}

export type WebsiteTab = 'website' | 'details' | 'domain';

/** The tab named by `?tab=`, or null for none or an unknown one. */
export function parseWebsiteTab(value: string | string[] | undefined): WebsiteTab | null {
  return value === 'website' || value === 'details' || value === 'domain' ? value : null;
}
