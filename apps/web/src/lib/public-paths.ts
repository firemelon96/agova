/**
 * The two ways guests reach the public booking pages (ADR-0006): the hosted pages under `/b`, and
 * the booking widget's pages under `/embed/b`, framed by a business's own site.
 */
export type PublicChannel = 'page' | 'embed';

/**
 * The business's base path in a channel: `/b/<slug>` or `/embed/b/<slug>`. On the business's own
 * domain (ADR-0017 decision 8) the hosted pages sit at the top, so it is empty.
 */
export function publicBase(slug: string, channel: PublicChannel, ownDomain = false): string {
  if (ownDomain && channel === 'page') return '';
  return `${channel === 'embed' ? '/embed' : ''}/b/${encodeURIComponent(slug)}`;
}

/** The business's first page: its base path, or `/` at the top of its own domain. */
export const homeOf = (base: string): string => base || '/';

/**
 * The one address search engines should list for a page shown both on Kumpas and on the business's
 * own live domain (ADR-0017 decision 8): the domain's. Nothing without one. Always https, which a
 * live domain has. `path` is "" for the first page.
 */
export function canonicalMetadata(ownAddress: string | null, path: string) {
  return ownAddress === null
    ? {}
    : { alternates: { canonical: `https://${ownAddress}${homeOf(path)}` } };
}

/**
 * The code a business pastes on its own site for one trip's Book button (ADR-0006 decision 2):
 * the loader, and a plain link to the trip page that still works without it. The link opens a new
 * tab when the loader is missing: website builders may show the code in a frame, where the trip
 * page refuses to load.
 */
export function bookButtonSnippet(origin: string, tripUrl: string): string {
  return [
    `<script src="${origin}/embed.js" async></script>`,
    `<a href="${tripUrl}" target="_blank" data-kumpas-book>Book now</a>`,
  ].join('\n');
}
