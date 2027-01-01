import { createHash } from 'node:crypto';
import type { PublicService } from '@agova/validation';
import { formatTourDuration, tourTypeLabel } from './services';

// The card a shared link shows when there is no photo for it (ADR-0006 decision 6): a ticket with
// the trip's or business's name, drawn by app/b/[slug]/share-card. Without the price on purpose:
// Facebook and others keep their own copy of the picture, so an old price could stay on a post.

export interface ShareCard {
  /** Above the title on a trip's card; null on the business's own. */
  business: string | null;
  title: string;
  detail: string;
}

/** The characters the card's fonts have (src/assets/share-card); others would draw as boxes. */
const NOT_DRAWN = /[^\u0020-\u007e\u00a0-\u00ac\u00ae-\u0148\u014a-\u017f–—‘’“”•…₱€™]/gu;

/** Text as the card can draw it: without emoji and the like. Null when letters would be lost. */
function drawable(text: string): string | null {
  const composed = text.normalize('NFC');
  if ((composed.match(NOT_DRAWN) ?? []).some((character) => /\p{L}|\p{N}/u.test(character))) {
    return null;
  }
  return composed.replace(NOT_DRAWN, ' ').replace(/\s+/g, ' ').trim() || null;
}

/** The card for a trip's link, or null when its name can't be drawn: the link then has no picture. */
export function tripShareCard(
  organization: { name: string },
  service: Pick<
    PublicService,
    'name' | 'tourType' | 'durationMinutes' | 'durationDays' | 'durationNights'
  >,
): ShareCard | null {
  const business = drawable(organization.name);
  const title = drawable(service.name);
  if (!business || !title) return null;
  const detail = `${tourTypeLabel(service.tourType)} · ${formatTourDuration(service)}`;
  return { business, title, detail };
}

/** The card for the business's own link, or null when its name can't be drawn. */
export function businessShareCard(organization: {
  name: string;
  profile: { slogan: string | null };
}): ShareCard | null {
  const title = drawable(organization.name);
  if (!title) return null;
  const detail = drawable(organization.profile.slogan ?? '') ?? 'Trips you can book online';
  return { business: null, title, detail };
}

/**
 * The card's address. `v` changes with the words on it, so sites that keep the old picture fetch
 * the new one (the route ignores it). `base` is what the business's page links start with.
 */
export function shareCardPath(base: string, card: ShareCard, serviceId?: string): string {
  const v = createHash('sha256').update(JSON.stringify(card)).digest('hex').slice(0, 12);
  const query = new URLSearchParams(serviceId ? { trip: serviceId, v } : { v });
  return `${base}/share-card?${query}`;
}

/** The title's column, and the height left to it by two lines above and two below. */
const TITLE_WIDTH = 608;
const TITLE_HEIGHT = 238;
const TITLE_SIZES = [104, 88, 76, 64, 52, 44] as const;
/** How wide the title's letters are, as shares of its size, rounded up from the font itself. */
const WIDTHS: readonly (readonly [RegExp, number])[] = [
  [/[ Iijl|',.:;!`’‘]/, 0.3],
  [/[()[\]/\\rft1-]/, 0.46],
  [/[mwMW@%æœÆŒ—…™]/, 1.01],
  [/[sz7EFLTvkcxeaZ?*"]/, 0.59],
];
const OTHER_WIDTH = 0.68;
const LETTER_SPACING = -0.03;
const widthOf = (text: string): number =>
  [...text].reduce(
    (sum, letter) =>
      sum + (WIDTHS.find(([letters]) => letters.test(letter))?.[1] ?? OTHER_WIDTH) + LETTER_SPACING,
    0,
  );
export const TITLE_LINE_HEIGHT = 1.06;

/** The largest size at which the title fits, and how many lines it may take. */
export function titleFit(title: string): { size: number; lines: number } {
  const words = title.split(' ').map(widthOf);
  const space = widthOf(' ');
  const room = (size: number) => ({
    size,
    lines: Math.floor(TITLE_HEIGHT / (size * TITLE_LINE_HEIGHT)),
  });
  for (const size of TITLE_SIZES) {
    const line = TITLE_WIDTH / size;
    if (words.some((word) => word > line)) continue;
    let lines = 1;
    let used = 0;
    for (const word of words) {
      if (used > 0 && used + space + word > line) {
        lines += 1;
        used = word;
      } else {
        used += (used > 0 ? space : 0) + word;
      }
    }
    if (lines <= room(size).lines) return room(size);
  }
  // Too long even so: the card cuts it with an ellipsis.
  return room(TITLE_SIZES[TITLE_SIZES.length - 1]!);
}
