/**
 * The two ways guests reach the public booking pages (ADR-0006): the hosted pages under `/b`, and
 * the booking widget's pages under `/embed/b`, framed by a business's own site.
 */
export type PublicChannel = 'page' | 'embed';

/** The business's base path in a channel: `/b/<slug>` or `/embed/b/<slug>`. */
export function publicBase(slug: string, channel: PublicChannel): string {
  return `${channel === 'embed' ? '/embed' : ''}/b/${encodeURIComponent(slug)}`;
}

/**
 * The code a business pastes on its own site for one trip's Book button (ADR-0006 decision 2):
 * the loader, and a plain link to the trip page that still works without it.
 */
export function bookButtonSnippet(origin: string, tripUrl: string): string {
  return [
    `<script src="${origin}/embed.js" async></script>`,
    `<a href="${tripUrl}" data-kumpas-book>Book now</a>`,
  ].join('\n');
}
