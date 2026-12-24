import {
  localDateSchema,
  RENTAL_BOOKING_GUESTS_MAX,
  RENTAL_ITEMS_MAX,
  type PublicRental,
  type PublicRentalAvailabilityResponse,
  type RentalPeriodUnit,
} from '@agova/validation';
import { priceRental, type RentalPriceResult } from '@agova/booking';
import {
  itemsNeeded,
  lengthChoices,
  lengthLabel,
  minuteOf,
  pickupTimes,
  rentalUnits,
} from './rental-booking';
import { minuteLabel } from './service-list';
import { formatMoney } from './services';

// Guests renting online (ADR-0021; boards RentalGuest and RentalBook): the choices, kept in the
// page's address so "Change" and the browser's back button bring them back, and the pages' lines.
// The API checks and prices everything again.

/** What the guest picked; a date or time not picked yet is null. */
export interface RentalPick {
  date: string | null;
  startTime: string | null;
  unit: RentalPeriodUnit;
  /** Hours or days. */
  length: number;
  guests: number;
  count: number;
}

export type CompleteRentalPick = RentalPick & { date: string; startTime: string };

export function isComplete(pick: RentalPick): pick is CompleteRentalPick {
  return pick.date !== null && pick.startTime !== null;
}

/** The shortest rental by the hour or the day. */
function shortest(rental: Pick<PublicRental, 'minHours' | 'minDays'>, unit: RentalPeriodUnit) {
  return (unit === 'HOUR' ? rental.minHours : rental.minDays) ?? 1;
}

/** How long the guest can rent for from the time picked, or from opening before one is. */
export function pickLengths(
  rental: PublicRental,
  { unit, startTime }: Pick<RentalPick, 'unit' | 'startTime'>,
): number[] {
  return lengthChoices(rental, unit, startTime ?? minuteLabel(rental.opensAtMinute));
}

/** A pick whose time and length fit how it is rented; what no longer fits falls back. */
export function fitPick(rental: PublicRental, pick: RentalPick): RentalPick {
  const units = rentalUnits(rental);
  const unit = units.includes(pick.unit) ? pick.unit : (units[0] ?? 'DAY');
  const startTime =
    pick.startTime !== null && pickupTimes(rental, unit).includes(pick.startTime)
      ? pick.startTime
      : null;
  const lengths = pickLengths(rental, { unit, startTime });
  const length = lengths.includes(pick.length)
    ? pick.length
    : pick.length > (lengths.at(-1) ?? 0)
      ? (lengths.at(-1) ?? shortest(rental, unit))
      : shortest(rental, unit);
  const count = Math.min(
    RENTAL_ITEMS_MAX,
    Math.max(pick.count, itemsNeeded(pick.guests, rental.guestsPerUnit)),
  );
  return { ...pick, unit, startTime, length, count };
}

/**
 * The choices in a page's address. Anything missing or that cannot be booked (a passed or closed
 * date, a time outside opening hours) is not picked; by the day comes first, as the board shows.
 */
export function readPick(
  query: Record<string, string | string[] | undefined>,
  rental: PublicRental,
  today: string,
  last: string,
): RentalPick {
  const text = (key: string) => {
    const value = query[key];
    return typeof value === 'string' ? value : '';
  };
  const whole = (key: string, max: number) => {
    const value = /^\d{1,6}$/.test(text(key)) ? Number(text(key)) : 0;
    return Math.min(max, Math.max(1, value));
  };
  const date = localDateSchema.safeParse(query['date']);
  const open =
    date.success &&
    date.data >= today &&
    date.data <= last &&
    !rental.closedDates.includes(date.data);
  const unit = text('unit') === 'HOUR' || rental.dailyPrice === null ? 'HOUR' : 'DAY';
  return fitPick(rental, {
    date: open ? date.data : null,
    startTime: text('time') || null,
    unit,
    length: text('length') === '' ? shortest(rental, unit) : whole('length', 999),
    guests: whole(
      'guests',
      Math.min(RENTAL_BOOKING_GUESTS_MAX, rental.guestsPerUnit * RENTAL_ITEMS_MAX),
    ),
    count: whole('count', RENTAL_ITEMS_MAX),
  });
}

/** The choices as the address keeps them. */
export function pickQuery(pick: RentalPick): string {
  return new URLSearchParams({
    ...(pick.date === null ? {} : { date: pick.date }),
    ...(pick.startTime === null ? {} : { time: pick.startTime }),
    unit: pick.unit,
    length: String(pick.length),
    guests: String(pick.guests),
    count: String(pick.count),
  }).toString();
}

/** The pick's price, with the API's own rules; guests are not told how many items there are. */
export function pickPrice(rental: PublicRental, pick: RentalPick): RentalPriceResult {
  return priceRental(
    { ...rental, itemCount: RENTAL_ITEMS_MAX },
    {
      unit: pick.unit,
      length: pick.length,
      count: pick.count,
      guests: pick.guests,
      startMinute: minuteOf(pick.startTime ?? '') ?? rental.opensAtMinute,
    },
  );
}

/** "Rental · by the hour or the day · each takes 2". */
export function publicRentalLine(
  rental: Pick<PublicRental, 'hourlyPrice' | 'dailyPrice' | 'guestsPerUnit'>,
): string {
  const by =
    rental.hourlyPrice !== null && rental.dailyPrice !== null
      ? 'by the hour or the day'
      : rental.hourlyPrice !== null
        ? 'by the hour'
        : 'by the day';
  return `Rental · ${by} · each takes ${rental.guestsPerUnit}`;
}

/** Its prices, by the day first: "₱500.00" "per day". */
export function rentalPrices(
  rental: Pick<PublicRental, 'hourlyPrice' | 'dailyPrice'>,
  currency: string,
): { amount: string; unit: string }[] {
  return [
    ...(rental.dailyPrice !== null
      ? [{ amount: formatMoney(rental.dailyPrice, currency), unit: 'per day' }]
      : []),
    ...(rental.hourlyPrice !== null
      ? [{ amount: formatMoney(rental.hourlyPrice, currency), unit: 'per hour' }]
      : []),
  ];
}

/** "Shortest rental: 3 hours, or 1 day." */
export function shortestRentalLine(
  rental: Pick<PublicRental, 'hourlyPrice' | 'dailyPrice' | 'minHours' | 'minDays'>,
): string {
  const parts = rentalUnits(rental).map((unit) => lengthLabel(unit, shortest(rental, unit)));
  return `Shortest rental: ${parts.join(', or ')}.`;
}

/** What is free for the guest's dates, and whether the items picked can be booked online. */
export function onlineFreeLine(
  {
    free,
    onlineFree,
  }: Pick<PublicRentalAvailabilityResponse['availability'], 'free' | 'onlineFree'>,
  count: number,
  businessName: string,
): { text: string; fits: boolean } {
  if (free === 0) {
    return { text: 'None free for your dates. Try another date, time or length.', fits: false };
  }
  if (onlineFree === 0) {
    return {
      text: `${free} free for your dates, but none can be booked online right now. Try again later, or contact ${businessName}.`,
      fits: false,
    };
  }
  const text =
    onlineFree < free
      ? `${free} free for your dates. Up to ${onlineFree} can be booked online.`
      : `${free} free for your dates.`;
  return onlineFree < count
    ? { text: `${text} You picked ${count}.`, fits: false }
    : { text, fits: true };
}
