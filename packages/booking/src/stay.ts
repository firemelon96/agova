import {
  BOOKING_AMOUNT_MAX_MINOR,
  STAY_NIGHTS_MAX,
  type BookingPrice,
  type BookingPriceLine,
  type PlaceType,
} from '@agova/validation';
import type { PriceOverride } from './price';

// Accommodation (ADR-0022): what a stay costs and the limits on it. Pure functions on local dates
// (YYYY-MM-DD) in the organization's timezone: a night is the date it starts on. The API's result
// counts; the web shows the same numbers before saving. What is free, and which nights are closed,
// only the database knows.

/** The longest stay guests book online (decision 11). */
export const STAY_ONLINE_NIGHTS_MAX = 30;
export { STAY_NIGHTS_MAX };

export interface StaySeason {
  /** For staff only: guests see the price, not the season. */
  name: string;
  /** The first and last night at this price, both included. */
  firstNight: string;
  lastNight: string;
  nightlyPrice: number;
}

export interface StayService {
  name: string;
  /** How many rooms like it; 1 for a house. */
  roomCount: number;
  /** The most guests in each room, children included. */
  guestsPerRoom: number;
  /** Adults in the price of each room. */
  adultsIncluded: number;
  /** For each adult above those, per night, in every season. */
  extraAdultFee: number;
  /** For nights with no season price. */
  nightlyPrice: number;
  seasons: readonly StaySeason[];
  minNights: number;
}

export interface StayRequest {
  /** The first night. */
  checkIn: string;
  /** The day the guest leaves: not a night of the stay. */
  checkOut: string;
  rooms: number;
  adults: number;
  /** They count toward the most guests and never pay. Infants are not counted at all. */
  children: number;
}

export type StayRefusal =
  'BAD_DATES' | 'TOO_SHORT' | 'TOO_LONG' | 'TOO_MANY_ROOMS' | 'TOO_MANY_GUESTS' | 'TOO_LARGE';

interface Refused<R> {
  ok: false;
  refusal: R;
  message: string;
}
export type StayPriceResult = { ok: true; price: BookingPrice } | Refused<StayRefusal>;

const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** A calendar date as midnight UTC, only to count days; NaN when it is not a real date. */
function dayValue(date: string): number {
  const value = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(value) && new Date(value).toISOString().slice(0, 10) === date ? value : NaN;
}

function addDays(date: string, days: number): string {
  return new Date(dayValue(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** "Fri 18 Dec 2026". */
function dateLabel(date: string): string {
  const day = new Date(dayValue(date));
  return `${WEEKDAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`;
}

function plural(count: number, one: string): string {
  return `${count} ${count === 1 ? one : `${one}s`}`;
}

/** How many nights a stay is: 18 to 21 December is 3. NaN when a date is not one. */
export function nightCount(checkIn: string, checkOut: string): number {
  return Math.round((dayValue(checkOut) - dayValue(checkIn)) / DAY_MS);
}

/** Each night of a stay, by the date it starts on: 18, 19 and 20 December for 18 to 21. */
export function stayNights(checkIn: string, checkOut: string): string[] {
  const count = nightCount(checkIn, checkOut);
  return count > 0 ? Array.from({ length: count }, (_, i) => addDays(checkIn, i)) : [];
}

/**
 * The season that sets a night's price (decision 6): where several cover it, the one with the
 * fewest nights. Two of equal length never overlap (a database rule). Null: the normal price.
 */
export function seasonOf(seasons: readonly StaySeason[], night: string): StaySeason | null {
  let found: StaySeason | null = null;
  for (const season of seasons) {
    if (night < season.firstNight || night > season.lastNight) continue;
    if (
      !found ||
      nightCount(season.firstNight, season.lastNight) <
        nightCount(found.firstNight, found.lastNight)
    ) {
      found = season;
    }
  }
  return found;
}

/**
 * The season that `season` can't be saved beside (decision 6): one with as many nights that shares
 * a night with it, so neither would set that night's price. Null when there is none.
 */
export function clashingSeason<T extends Pick<StaySeason, 'firstNight' | 'lastNight'>>(
  seasons: readonly T[],
  season: Pick<StaySeason, 'firstNight' | 'lastNight'>,
): T | null {
  const nights = nightCount(season.firstNight, season.lastNight);
  return (
    seasons.find(
      (s) =>
        nightCount(s.firstNight, s.lastNight) === nights &&
        s.firstNight <= season.lastNight &&
        s.lastNight >= season.firstNight,
    ) ?? null
  );
}

/**
 * The limits on a stay (decisions 3, 7 and 11): it has at least the shortest stay's nights and at
 * most `maxNights`, no more rooms than there are, and no more guests than they take.
 */
export function checkStay(
  service: StayService,
  request: StayRequest,
  maxNights: number = STAY_NIGHTS_MAX,
): { ok: true; nights: number } | Refused<StayRefusal> {
  const refuse = (refusal: StayRefusal, message: string) =>
    ({ ok: false, refusal, message }) as const;
  const nights = nightCount(request.checkIn, request.checkOut);
  if (!(nights > 0)) return refuse('BAD_DATES', 'Check-out is after check-in.');
  if (nights < service.minNights) {
    return refuse('TOO_SHORT', `The shortest stay is ${plural(service.minNights, 'night')}.`);
  }
  if (nights > maxNights) {
    return refuse('TOO_LONG', `The longest stay is ${plural(maxNights, 'night')}.`);
  }
  if (request.rooms > service.roomCount) {
    return refuse(
      'TOO_MANY_ROOMS',
      service.roomCount === 1
        ? 'There is only one of these.'
        : `There are ${service.roomCount} rooms like this.`,
    );
  }
  const limit = request.rooms * service.guestsPerRoom;
  if (request.adults + request.children > limit) {
    return refuse(
      'TOO_MANY_GUESTS',
      request.rooms === 1
        ? `This takes at most ${plural(limit, 'guest')}, children included.`
        : `${request.rooms} rooms take at most ${plural(limit, 'guest')}, children included.`,
    );
  }
  return { ok: true, nights };
}

/**
 * Prices a stay (decisions 6 and 7), after the limits of checkStay: each night at its own date's
 * price, for each room; then the fee for every adult above those included, for every night. There
 * are no other fees. An override replaces the price, with its reason, as for tours (ADR-0004
 * rule 1). One line a night, so the booking keeps what each night cost.
 */
export function priceStay(
  service: StayService,
  request: StayRequest,
  options: { maxNights?: number; override?: PriceOverride | undefined } = {},
): StayPriceResult {
  const checked = checkStay(service, request, options.maxNights);
  if (!checked.ok) return checked;
  const lines: BookingPriceLine[] = stayNights(request.checkIn, request.checkOut).map((night) => {
    const season = seasonOf(service.seasons, night);
    const unitAmount = season ? season.nightlyPrice : service.nightlyPrice;
    return {
      kind: 'NIGHT',
      label: dateLabel(night),
      quantity: request.rooms,
      unitAmount,
      amount: request.rooms * unitAmount,
      night,
      ...(season ? { season: season.name } : {}),
    };
  });
  const extra = Math.max(0, request.adults - request.rooms * service.adultsIncluded);
  if (extra > 0 && service.extraAdultFee > 0) {
    const quantity = extra * checked.nights;
    lines.push({
      kind: 'EXTRA_ADULT',
      label: `${plural(extra, 'extra adult')} × ${plural(checked.nights, 'night')}`,
      quantity,
      unitAmount: service.extraAdultFee,
      amount: quantity * service.extraAdultFee,
    });
  }
  const { override } = options;
  const listPriceAmount = lines.reduce((sum, l) => sum + l.amount, 0);
  const priceAmount = override ? override.amount : listPriceAmount;
  if (listPriceAmount > BOOKING_AMOUNT_MAX_MINOR || priceAmount > BOOKING_AMOUNT_MAX_MINOR) {
    return {
      ok: false,
      refusal: 'TOO_LARGE',
      message: 'This booking is too large to total. Split it into smaller bookings.',
    };
  }
  return {
    ok: true,
    price: {
      serviceName: service.name,
      lines,
      listPriceAmount,
      priceAmount,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: priceAmount,
      overrideReason: override ? override.reason : null,
    },
  };
}

/**
 * Whether a stay may still start on `checkIn` (decision 11), `now` being the organization's local
 * date and minutes after midnight: never on a past date; tonight until the check-in time for
 * guests, and at any time for staff.
 */
export function canCheckInOn(
  checkIn: string,
  now: { date: string; minute: number },
  checkInMinute: number,
  by: 'STAFF' | 'GUEST',
): boolean {
  if (checkIn !== now.date) return checkIn > now.date;
  return by === 'STAFF' || now.minute < checkInMinute;
}

/** The last day a guest's cancellation returns the whole deposit (decision 10). */
export function refundUntil(checkIn: string, refundDays: number): string {
  return addDays(checkIn, -refundDays);
}

/**
 * The terms a guest pays a deposit under (decision 10), as shown before paying, on the booking and
 * in its emails. `today`, before paying: a stay already inside the days says so.
 */
export function refundTermsText(checkIn: string, refundDays: number, today?: string): string {
  const until = refundUntil(checkIn, refundDays);
  if (today !== undefined && today > until) {
    return refundDays === 0
      ? 'The deposit is not returned if you cancel.'
      : `Cancel at least ${plural(refundDays, 'day')} before check-in to get the deposit back. This stay is closer than that, so its deposit is not returned if you cancel.`;
  }
  return `Cancel by ${dateLabel(until)} to get the whole deposit back. After that it is not returned.`;
}

/**
 * Whether guests must pay a deposit to book this online: an entire house, or a listing made of
 * rooms of its own, since one booking closes all of it (owner decision, 2026-12-30). Staff can
 * always book it without one.
 */
export function needsDepositOnline(listing: { placeType: PlaceType; hasRooms: boolean }): boolean {
  return listing.placeType === 'HOUSE' || listing.hasRooms;
}

/**
 * What of a paid deposit is due back when a stay is cancelled on the local date `today` (decision
 * 10): all of it when the business cancels, or up to `refundDays` before check-in; after that
 * nothing.
 */
export function stayRefundDue(
  deposit: number,
  stay: { checkIn: string; refundDays: number },
  today: string,
  cancelledBy: 'GUEST' | 'BUSINESS',
): number {
  return cancelledBy === 'BUSINESS' || today <= refundUntil(stay.checkIn, stay.refundDays)
    ? deposit
    : 0;
}
