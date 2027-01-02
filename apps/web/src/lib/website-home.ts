import type { PublicCatalogResponse, PublicService, StoredImage } from '@agova/validation';
import { activityLabel } from './activities';
import { addDays } from './departures';
import { cardLabel, weekdayOf } from './public-dates';

// The top of a business's website (board "Business website home, built to be found"): what it says
// and shows, worked out from the business's own trips and settings. Nothing is claimed that the
// business did not enter.

/** Days shown at once in "Which day?". */
export const STRIP_DAYS = 7;
/** Most adults the search takes; children are added on the trip's page. */
export const SEARCH_ADULTS_MAX = 20;
/** How far ahead to look for the first day to suggest. */
const SUGGEST_WITHIN_DAYS = 60;

/** The days a trip runs: all the day strip needs of it in the browser. */
export type TripDays = Pick<PublicService, 'operatingWeekdays' | 'closedDates'>;

/** Whether the trip's schedule is open on a date; says nothing about seats. */
export function runsOn(trip: TripDays, date: string): boolean {
  return trip.operatingWeekdays.includes(weekdayOf(date)) && !trip.closedDates.includes(date);
}

/** The day chosen at first: the next one a trip runs, from tomorrow, since today's may have left. */
export function suggestedDay(trips: readonly TripDays[], today: string): string {
  const tomorrow = addDays(today, 1);
  for (let i = 0; i < SUGGEST_WITHIN_DAYS; i++) {
    const date = addDays(tomorrow, i);
    if (trips.some((trip) => runsOn(trip, date))) return date;
  }
  return tomorrow;
}

/** "Sat 16 Jan". */
export function shortDay(date: string): string {
  const { weekday, day, month } = cardLabel(date);
  return `${weekday} ${day} ${month}`;
}

/**
 * The sentence under the headline when the business wrote none: who it is and what it does, from
 * its trips' activities. Null when they have none.
 */
export function introSentence(
  name: string,
  services: readonly Pick<PublicService, 'activity'>[],
): string | null {
  const activities = [
    ...new Set(services.flatMap((s) => (s.activity ? [activityLabel(s.activity)] : []))),
  ].map((label) => label.toLowerCase());
  if (activities.length === 0) return null;
  const list = new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(activities);
  return `${name} offers ${list}.`;
}

/** How guests pay, when it is the same for every trip they can book online; otherwise null. */
export function paymentLine(
  services: readonly Pick<PublicService, 'bookableOnline' | 'depositPercent'>[],
): string | null {
  const deposits = services.filter((s) => s.bookableOnline).map((s) => s.depositPercent);
  if (deposits.length === 0) return null;
  if (deposits.every((d) => d === null)) return 'Book online and pay on the day.';
  if (deposits.every((d) => d !== null && d < 100)) {
    return 'Pay a deposit online and the rest on the day.';
  }
  return null;
}

export interface HomePicture {
  image: StoredImage;
  /** The trip it shows; empty for the cover photo, which says nothing the page does not. */
  alt: string;
}

export interface HomePictures {
  /** The featured trip, when the large picture is its own photo or video. */
  featured: PublicService | null;
  /** The large picture; null when the featured trip's video takes its place. */
  main: HomePicture | null;
  /** Up to two smaller ones. */
  side: HomePicture[];
}

/**
 * The pictures beside the search: the featured trip's video or photo, or else the cover photo, or
 * else the trips' own. Null without any: the heading and search then take the full width. Kumpas
 * never picks a featured trip itself, so only the business's choice is labelled as one.
 */
export function homePictures(
  services: PublicCatalogResponse['services'],
  cover: StoredImage | null,
): HomePictures | null {
  const chosen = services.find((service) => service.featured);
  const featured = chosen && (chosen.video || chosen.photos.length > 0) ? chosen : null;
  const own = (featured?.photos ?? []).map((image) => ({ image, alt: featured?.name ?? '' }));
  const rest = services
    .filter((service) => service !== featured)
    .flatMap((s) => (s.photos[0] ? [{ image: s.photos[0], alt: s.name }] : []));
  const coverPicture = cover ? [{ image: cover, alt: '' }] : [];

  if (featured?.video) {
    return { featured, main: null, side: [...coverPicture, ...own, ...rest].slice(0, 2) };
  }
  const [main, ...side] = featured
    ? [...own.slice(0, 1), ...coverPicture, ...own.slice(1), ...rest]
    : [...coverPicture, ...rest];
  return main ? { featured, main, side: side.slice(0, 2) } : null;
}
