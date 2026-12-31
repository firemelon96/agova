import {
  defaultWebsiteContent,
  NO_WEBSITE_IMAGES,
  websiteBrandColourSchema,
  websiteFontPairingSchema,
} from '@agova/validation';
import { describe, expect, it } from 'vitest';
import { getPublicWebsite } from '../src/lib/public';
import {
  BRAND_COLOURS,
  FONT_PAIRINGS,
  getWebsite,
  parseWebsiteTab,
  websiteStatus,
} from '../src/lib/website';

const BASE = 'http://api.test';
const COOKIE = 'better-auth.session_token=abc.def';
const ORG_ID = '019a0000-0000-7000-8000-000000000001';
const content = defaultWebsiteContent('Island Tours', 'Small groups.');

function respondWith(url: string, status: number, body: unknown, cookie?: string): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(url);
    expect(new Headers(init?.headers).get('cookie')).toBe(cookie ?? null);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

describe('getWebsite', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/website`;
  const answer = {
    plan: 'WEBSITE',
    link: '/b/island-tours',
    draft: content,
    draftImages: NO_WEBSITE_IMAGES,
    live: false,
    liveLogo: null,
    publishedAt: null,
    unpublishedChanges: true,
  };

  it('returns the draft and its state', async () => {
    expect(await getWebsite(BASE, COOKIE, ORG_ID, respondWith(url, 200, answer, COOKIE))).toEqual({
      state: 'ok',
      ...answer,
    });
  });

  it('maps the API refusals and odd answers', async () => {
    expect(await getWebsite(BASE, null, ORG_ID)).toEqual({ state: 'signed-out' });
    expect(await getWebsite(BASE, COOKIE, ORG_ID, respondWith(url, 401, {}, COOKIE))).toEqual({
      state: 'signed-out',
    });
    expect(await getWebsite(BASE, COOKIE, ORG_ID, respondWith(url, 404, {}, COOKIE))).toEqual({
      state: 'not-found',
    });
    const odd = { ...answer, draft: { ...content, brandColour: '#000' } };
    expect(await getWebsite(BASE, COOKIE, ORG_ID, respondWith(url, 200, odd, COOKIE))).toEqual({
      state: 'unavailable',
    });
  });
});

describe('getPublicWebsite', () => {
  const url = `${BASE}/api/v1/public/organizations/island-tours/website`;

  it('returns the published site, or none', async () => {
    const logo = { id: ORG_ID, url: 'https://media.test/i/logo.webp', width: 400, height: 200 };
    const images = { ...NO_WEBSITE_IMAGES, logo };
    const website = { content, images, publishedAt: '2026-12-12T10:00:00.000Z' };
    expect(
      await getPublicWebsite(BASE, null, 'island-tours', respondWith(url, 200, { website })),
    ).toEqual({ state: 'ok', website });
    expect(
      await getPublicWebsite(BASE, null, 'island-tours', respondWith(url, 200, { website: null })),
    ).toEqual({ state: 'ok', website: null });
  });

  it('treats a refused or odd answer as not ok', async () => {
    expect(await getPublicWebsite(BASE, null, 'island-tours', respondWith(url, 404, {}))).toEqual({
      state: 'not-found',
    });
    expect(
      await getPublicWebsite(
        BASE,
        null,
        'island-tours',
        respondWith(url, 200, { website: { content: { preset: 'x' }, publishedAt: 'x' } }),
      ),
    ).toEqual({ state: 'unavailable' });
  });
});

/** WCAG 2 contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('the website palette', () => {
  it('has a colour and a font pairing for every choice the schema allows', () => {
    expect(Object.keys(BRAND_COLOURS).sort()).toEqual([...websiteBrandColourSchema.options].sort());
    expect(Object.keys(FONT_PAIRINGS).sort()).toEqual([...websiteFontPairingSchema.options].sort());
  });

  it('keeps text readable: white on the colour, dark text on the tint (WCAG AA)', () => {
    for (const [name, colour] of Object.entries(BRAND_COLOURS)) {
      expect(contrast('#ffffff', colour.base), name).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#0f172a', colour.tint), name).toBeGreaterThanOrEqual(4.5);
      expect(colour.base).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});

describe('websiteStatus', () => {
  it('says whether guests see the website, and whether changes wait', () => {
    expect(websiteStatus({ live: false, unpublishedChanges: true }).label).toBe('Not published');
    expect(websiteStatus({ live: true, unpublishedChanges: false })).toEqual({
      label: 'Published',
      variant: 'success',
    });
    expect(websiteStatus({ live: true, unpublishedChanges: true }).variant).toBe('warning');
  });
});

describe('parseWebsiteTab', () => {
  it('reads the tab from the address, and nothing else', () => {
    expect(parseWebsiteTab('details')).toBe('details');
    expect(parseWebsiteTab('website')).toBe('website');
    expect(parseWebsiteTab('domain')).toBe('domain');
    expect(parseWebsiteTab('other')).toBeNull();
    expect(parseWebsiteTab(['details', 'website'])).toBeNull();
    expect(parseWebsiteTab(undefined)).toBeNull();
  });
});
