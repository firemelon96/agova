import { priceBooking } from '@agova/booking';
import type {
  PublicCatalogResponse,
  PublicDeparture,
  PublicService,
  StoredImage,
} from '@agova/validation';
import { activityLabel } from './activities';
import { addDays } from './departures';
import { partyLimit } from './guest-booking';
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

/** "Saturday 16 Jan". */
export function longDay(date: string): string {
  const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long' }).format(
    new Date(`${date}T00:00:00Z`),
  );
  return `${weekday} ${shortDay(date).split(' ').slice(1).join(' ')}`;
}

/** What the search button says; `free` is null until the seats are known. */
export function seeToursText(free: number | null, day: string): string {
  if (free === null) return `See tours for ${shortDay(day)}`;
  if (free === 0) return 'See the next free days';
  return `See ${free} ${free === 1 ? 'tour' : 'tours'} free`;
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

/** What the list of free trips needs of a trip in the browser. */
export type SearchTrip = Omit<PublicService, 'itinerary' | 'inclusions' | 'video' | 'closedDates'>;

/** Seats as the API listed them, complete for the dates `from` to `to`. */
export interface KnownSeats {
  from: string;
  to: string;
  /** By trip, then by date. */
  starts: ReadonlyMap<string, ReadonlyMap<string, readonly PublicDeparture[]>>;
}

/**
 * The departures of one answer, by trip and date. A cut-off answer is complete only up to the day
 * before the last one it lists.
 */
export function knownSeats(
  asked: { from: string; to: string },
  { departures, truncated }: { departures: readonly PublicDeparture[]; truncated: boolean },
): KnownSeats {
  const starts = new Map<string, Map<string, PublicDeparture[]>>();
  for (const d of departures) {
    const days = starts.get(d.serviceId) ?? new Map<string, PublicDeparture[]>();
    starts.set(d.serviceId, days);
    days.set(d.localDate, [...(days.get(d.localDate) ?? []), d]);
  }
  const lastListed = departures.at(-1)?.localDate;
  const to = truncated && lastListed ? addDays(lastListed, -1) : asked.to;
  // One day always counts as known, or it would be asked for again and again.
  return { from: asked.from, to: to < asked.from ? asked.from : to, starts };
}

export interface TripOnDay {
  /** The group can book it online that day. */
  free: boolean;
  /** Each start and its seats, such as "08:00, 11 left"; `fits` when the group can take it. */
  starts: { key: string; label: string; fits: boolean }[];
  /** "Room for 2." or why not. */
  says: string;
  /** What the whole group pays, fees on the day included; null when it is not free. */
  total: { amount: number; feesOnDay: boolean } | null;
}

const seats = (n: number) => `${n} ${n === 1 ? 'seat' : 'seats'}`;

/**
 * Whether a group of adults can book a trip on a day, and what it says. The API decides the seats
 * and refuses a booking by the same numbers; the price follows its own rules (packages/booking).
 */
export function tripOnDay(
  trip: SearchTrip,
  known: KnownSeats,
  date: string,
  adults: number,
): TripOnDay {
  // Closed by a private package of the same tour (ADR-0014 decision 5): no trip, not a full one.
  const open = (known.starts.get(trip.id)?.get(date) ?? []).filter((d) => !d.closed);
  const isPrivate = !trip.joinerEnabled;
  const quote = priceBooking(trip, { adults, children: 0, infants: 0, isPrivate });
  const fits = (d: PublicDeparture) =>
    trip.bookableOnline &&
    quote.ok &&
    (!isPrivate || d.privateOnline) &&
    partyLimit(d, isPrivate) >= adults;
  const starts = open.map((d) => {
    const taken = isPrivate ? !d.privateAvailable : d.seatsLeft <= 0;
    const left = isPrivate ? (taken ? 'taken' : 'free') : taken ? 'full' : `${d.seatsLeft} left`;
    return { key: d.id ?? d.startsAt, label: `${d.localTime}, ${left}`, fits: fits(d) };
  });
  const free = starts.some((start) => start.fits);
  return {
    free,
    starts,
    says: free ? (isPrivate ? 'Free for your group.' : `Room for ${adults}.`) : whyNot(),
    total:
      free && quote.ok
        ? { amount: quote.price.totalAmount, feesOnDay: quote.price.payOnDayAmount > 0 }
        : null,
  };

  function whyNot(): string {
    const day = shortDay(date);
    if (open.length === 0) return `No trip on ${day}.`;
    if (isPrivate) {
      const available = open.filter((d) => d.privateAvailable);
      if (available.length === 0) return `Taken on ${day}.`;
      const most = Math.max(...available.map((d) => d.seatsLeft));
      if (most < adults) return `Takes groups of up to ${most}.`;
      return 'Contact us to book this for your group.';
    }
    const left = Math.max(...open.map((d) => d.seatsLeft));
    if (left <= 0) return `Full on ${day}.`;
    if (left < adults) return `Only ${seats(left)} left.`;
    const online = Math.max(...open.map((d) => partyLimit(d, false)));
    return online > 0
      ? `Only ${seats(online)} can be booked online right now.`
      : 'Contact us to book this day.';
  }
}

/** The next day after `date` the group can book the trip, among the days known; or null. */
export function nextFreeDay(
  trip: SearchTrip,
  known: KnownSeats,
  date: string,
  adults: number,
): string | null {
  if (!trip.bookableOnline) return null;
  const days = [...(known.starts.get(trip.id)?.keys() ?? [])].sort();
  return (
    days.find((day) => day > date && day <= known.to && tripOnDay(trip, known, day, adults).free) ??
    null
  );
}

/** The adults in a page's address (`?adults=3`), or null when missing or out of range. */
export function adultsParam(value: string | string[] | undefined): number | null {
  if (typeof value !== 'string' || !/^\d{1,2}$/.test(value)) return null;
  const adults = Number(value);
  return adults >= 1 && adults <= SEARCH_ADULTS_MAX ? adults : null;
}
