import {
  BOOKING_AMOUNT_MAX_MINOR,
  type BookingPrice,
  type BookingPriceLine,
} from '@agova/validation';
import type { PriceOverride } from './price';

// Rentals (ADR-0021): what a rental booking costs and the limits on it. Pure functions, in the
// organization's local dates and minutes: the API turns them into UTC instants and its result
// counts; the web's booking form shows the same numbers before saving.

export type RentalPeriodUnit = 'HOUR' | 'DAY';

export interface RentalService {
  name: string;
  /** How many items the rental has (decision 5). */
  itemCount: number;
  /** Guests per item: the party is at most this × the items booked (decision 8). */
  guestsPerUnit: number;
  /** Null when not rented by the hour; likewise by the day. At least one is set. */
  hourlyPrice: number | null;
  dailyPrice: number | null;
  /** Shortest rental, with its price. */
  minHours: number | null;
  minDays: number | null;
  /** Minutes after local midnight, on the half hour. */
  opensAtMinute: number;
  closesAtMinute: number;
}

export interface RentalRequest {
  unit: RentalPeriodUnit;
  /** Hours or days. */
  length: number;
  /** Items booked. */
  count: number;
  /** Everyone in the party. */
  guests: number;
  /** Pick-up, in minutes after local midnight. */
  startMinute: number;
}

export type RentalRefusal =
  | 'NOT_BY_HOUR'
  | 'NOT_BY_DAY'
  | 'TOO_SHORT'
  | 'NOT_ON_HALF_HOUR'
  | 'CLOSED_AT_PICKUP'
  | 'BACK_AFTER_CLOSING'
  | 'TOO_MANY_ITEMS'
  | 'TOO_MANY_GUESTS'
  | 'TOO_LARGE';

export type RentalPriceResult =
  { ok: true; price: BookingPrice } | { ok: false; refusal: RentalRefusal; message: string };

/** Pick-ups start every 30 minutes while the rental is open (decision 6). */
export const RENTAL_PICKUP_STEP_MINUTES = 30;

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function clock(minute: number): string {
  const h = Math.floor(minute / 60);
  return `${String(h).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** "4 hours", "1 day". */
export function rentalLengthText(unit: RentalPeriodUnit, length: number): string {
  return unit === 'HOUR' ? plural(length, 'hour') : plural(length, 'day');
}

/** The most guests a booking of `count` items takes (decision 8). */
export function rentalGuestLimit(service: Pick<RentalService, 'guestsPerUnit'>, count: number) {
  return count * service.guestsPerUnit;
}

/**
 * The limits on a rental booking (decisions 5, 6 and 8), before availability, which only the
 * database knows: the rental is rented that way, at least its shortest rental; pick-up is on the
 * half hour while it is open; an hour rental is back by closing (a day rental is back at its
 * pick-up time on its last day); no more items than it has; no more guests than they take.
 */
export function checkRental(
  service: RentalService,
  request: RentalRequest,
): { ok: true } | { ok: false; refusal: RentalRefusal; message: string } {
  const refuse = (refusal: RentalRefusal, message: string) =>
    ({ ok: false, refusal, message }) as const;
  const byHour = request.unit === 'HOUR';
  const rate = byHour ? service.hourlyPrice : service.dailyPrice;
  const shortest = byHour ? service.minHours : service.minDays;
  if (rate === null || shortest === null) {
    return byHour
      ? refuse('NOT_BY_HOUR', 'This rental is not rented by the hour.')
      : refuse('NOT_BY_DAY', 'This rental is not rented by the day.');
  }
  if (request.length < shortest) {
    return refuse(
      'TOO_SHORT',
      `The shortest rental is ${rentalLengthText(request.unit, shortest)}.`,
    );
  }
  if (request.startMinute % RENTAL_PICKUP_STEP_MINUTES !== 0) {
    return refuse('NOT_ON_HALF_HOUR', 'Pick-up is on the hour or the half hour.');
  }
  const hours = `${clock(service.opensAtMinute)} to ${clock(service.closesAtMinute)}`;
  if (
    request.startMinute < service.opensAtMinute ||
    request.startMinute >= service.closesAtMinute
  ) {
    return refuse('CLOSED_AT_PICKUP', `Pick-up is while the rental is open, ${hours}.`);
  }
  if (byHour && request.startMinute + request.length * 60 > service.closesAtMinute) {
    return refuse(
      'BACK_AFTER_CLOSING',
      `An hour rental is back by closing, ${clock(service.closesAtMinute)}. For longer, rent it by the day.`,
    );
  }
  if (request.count > service.itemCount) {
    return refuse('TOO_MANY_ITEMS', `This rental has ${plural(service.itemCount, 'item')}.`);
  }
  const limit = rentalGuestLimit(service, request.count);
  if (request.guests > limit) {
    return refuse(
      'TOO_MANY_GUESTS',
      `${plural(request.count, 'item')} take at most ${plural(limit, 'guest')}.`,
    );
  }
  return { ok: true };
}

/**
 * Prices a rental booking (decision 7): items × hours × the hourly price, or items × days × the
 * daily price, after the limits of checkRental. A rental has no fees. An override replaces the
 * price, with its reason, as for tours (ADR-0004 rule 1).
 */
export function priceRental(
  service: RentalService,
  request: RentalRequest,
  override?: PriceOverride,
): RentalPriceResult {
  const checked = checkRental(service, request);
  if (!checked.ok) return checked;
  const rate = (request.unit === 'HOUR' ? service.hourlyPrice : service.dailyPrice) ?? 0;
  const quantity = request.count * request.length;
  const line: BookingPriceLine = {
    kind: 'RENTAL',
    label: `${plural(request.count, 'item')} × ${rentalLengthText(request.unit, request.length)}`,
    quantity,
    unitAmount: rate,
    amount: quantity * rate,
  };
  const priceAmount = override ? override.amount : line.amount;
  if (line.amount > BOOKING_AMOUNT_MAX_MINOR || priceAmount > BOOKING_AMOUNT_MAX_MINOR) {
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
      lines: [line],
      listPriceAmount: line.amount,
      priceAmount,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: priceAmount,
      overrideReason: override ? override.reason : null,
    },
  };
}

/**
 * When the items are due back, as a local date and minute (decision 6): an hour rental the same
 * day, `length` hours later; a day rental at its pick-up time, `length` days later. `date` is
 * YYYY-MM-DD.
 */
export function rentalReturn(
  date: string,
  startMinute: number,
  unit: RentalPeriodUnit,
  length: number,
): { date: string; minute: number } {
  if (unit === 'HOUR') return { date, minute: startMinute + length * 60 };
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + length);
  return { date: day.toISOString().slice(0, 10), minute: startMinute };
}

/** What a booking holds, in the words guests and staff read, with the verbs that agree. */
export interface HeldWords {
  name: 'seat' | 'seats' | 'item' | 'items' | 'room' | 'rooms';
  are: 'is' | 'are';
  were: 'was' | 'were';
  go: 'goes' | 'go';
}

/**
 * A tour or transfer holds seats; a rental holds its items and a stay its rooms. Shared by the
 * emails and the web.
 */
export function heldWords(
  rental: { count: number } | null,
  stay: { rooms: number } | null = null,
): HeldWords {
  const count = stay?.rooms ?? rental?.count;
  const word = stay ? ('room' as const) : rental ? ('item' as const) : ('seat' as const);
  return count === 1
    ? { name: word, are: 'is', were: 'was', go: 'goes' }
    : { name: `${word}s`, are: 'are', were: 'were', go: 'go' };
}
