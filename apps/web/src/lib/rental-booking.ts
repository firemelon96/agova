import { rentalLengthText, rentalReturn, RENTAL_PICKUP_STEP_MINUTES } from '@agova/booking';
import {
  RENTAL_BOOKING_DAYS_MAX,
  RENTAL_BOOKING_HOURS_MAX,
  type RentalAvailability,
  type RentalPeriodUnit,
  type RentalSettings,
} from '@agova/validation';
import { formatLocalDate } from './departures';
import { minuteLabel, rentedByLabel } from './service-list';
import { formatMoney } from './services';

// The staff New booking for a rental (ADR-0021; boards RentalNewBooking and
// RentalNewBookingReview): its choices and lines. The API checks everything again.

export const RENTAL_BOOKING_STEPS = [
  { id: 'item', title: 'Item' },
  { id: 'when', title: 'When and how many' },
  { id: 'guest', title: 'Guest' },
  { id: 'review', title: 'Review' },
] as const;
export type RentalBookingStepId = (typeof RENTAL_BOOKING_STEPS)[number]['id'];

/** "Step 2 of 4." */
export function rentalStepCounter(id: RentalBookingStepId): string {
  const index = RENTAL_BOOKING_STEPS.findIndex((s) => s.id === id);
  return `Step ${index + 1} of ${RENTAL_BOOKING_STEPS.length}.`;
}

/** "09:00" as minutes after midnight; null when it is not a time. */
export function minuteOf(time: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** How the rental is rented: hours, days or both, in that order. */
export function rentalUnits(
  rental: Pick<RentalSettings, 'hourlyPrice' | 'dailyPrice'>,
): RentalPeriodUnit[] {
  return [
    ...(rental.hourlyPrice !== null ? (['HOUR'] as const) : []),
    ...(rental.dailyPrice !== null ? (['DAY'] as const) : []),
  ];
}

/**
 * Pick-up times, every 30 minutes while open (decision 6). By the hour, only those that leave the
 * shortest rental before closing.
 */
export function pickupTimes(
  rental: Pick<RentalSettings, 'opensAtMinute' | 'closesAtMinute' | 'minHours'>,
  unit: RentalPeriodUnit,
): string[] {
  const last =
    unit === 'HOUR'
      ? rental.closesAtMinute - (rental.minHours ?? 1) * 60
      : rental.closesAtMinute - RENTAL_PICKUP_STEP_MINUTES;
  const times: string[] = [];
  for (let m = rental.opensAtMinute; m <= last; m += RENTAL_PICKUP_STEP_MINUTES) {
    times.push(minuteLabel(m));
  }
  return times;
}

/**
 * How long, from the shortest rental: by the hour up to closing (at most a day of hours); by the
 * day up to the longest booking (30 days, an assumption to confirm).
 */
export function lengthChoices(
  rental: Pick<RentalSettings, 'closesAtMinute' | 'minHours' | 'minDays'>,
  unit: RentalPeriodUnit,
  startTime: string,
): number[] {
  const shortest = (unit === 'HOUR' ? rental.minHours : rental.minDays) ?? 1;
  const start = minuteOf(startTime);
  const longest =
    unit === 'HOUR'
      ? Math.min(
          RENTAL_BOOKING_HOURS_MAX,
          start === null
            ? RENTAL_BOOKING_HOURS_MAX
            : Math.floor((rental.closesAtMinute - start) / 60),
        )
      : RENTAL_BOOKING_DAYS_MAX;
  const choices: number[] = [];
  for (let n = shortest; n <= longest; n += 1) choices.push(n);
  return choices;
}

/** "4 hours", "2 days". */
export function lengthLabel(unit: RentalPeriodUnit, length: number): string {
  return rentalLengthText(unit, length);
}

/** The fewest items a party needs (decision 8). */
export function itemsNeeded(guests: number, guestsPerUnit: number): number {
  return Math.max(1, Math.ceil(guests / Math.max(1, guestsPerUnit)));
}

/** When the items are due back, as a local date and "HH:MM". */
export function returnOf(
  date: string,
  startTime: string,
  unit: RentalPeriodUnit,
  length: number,
): { date: string; time: string } | null {
  const start = minuteOf(startTime);
  if (start === null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const back = rentalReturn(date, start, unit, length);
  return { date: back.date, time: minuteLabel(back.minute) };
}

/** "Back by Sat, 19 Dec 2026 at 09:00, the pick-up time on the last day." */
export function returnLine(
  date: string,
  startTime: string,
  unit: RentalPeriodUnit,
  length: number,
): string | null {
  const back = returnOf(date, startTime, unit, length);
  if (!back) return null;
  return unit === 'HOUR'
    ? `Back by ${back.time} the same day.`
    : `Back by ${formatLocalDate(back.date)} at ${back.time}, the pick-up time on the last day.`;
}

/** "Scooter: by the day · ₱500.00 per day · each takes 2". */
export function rentalChoiceLine(
  rental: Pick<RentalSettings, 'hourlyPrice' | 'dailyPrice' | 'guestsPerUnit'>,
  currency: string,
): string {
  const prices = [
    rental.hourlyPrice !== null && `${formatMoney(rental.hourlyPrice, currency)} per hour`,
    rental.dailyPrice !== null && `${formatMoney(rental.dailyPrice, currency)} per day`,
  ].filter(Boolean);
  return [rentedByLabel(rental), ...prices, `each takes ${rental.guestsPerUnit}`].join(' · ');
}

/** The free-items heading: whether the items asked for fit (RentalNewBooking board). */
export function freeHeadline(free: number, wanted: number): { text: string; fits: boolean } {
  if (free === 0) return { text: 'None free for the whole time', fits: false };
  if (free >= wanted) {
    return { text: `${free} free for the whole time, so ${wanted} fit`, fits: true };
  }
  return {
    text: `Only ${free} free for the whole time, fewer than the ${wanted} asked for`,
    fits: false,
  };
}

/** Each day's card: "Thu 17, from 09:00", "Fri 18", "Sat 19, to 09:00". */
export function dayCards(
  availability: Pick<RentalAvailability, 'days' | 'itemCount' | 'returnTime'>,
  startTime: string,
): { date: string; label: string; free: string }[] {
  const { days } = availability;
  return days.map((day, i) => {
    const name = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
    }).format(new Date(`${day.date}T00:00:00Z`));
    const first = i === 0;
    const last = i === days.length - 1;
    const label =
      first && last
        ? `${name}, ${startTime} – ${availability.returnTime}`
        : first
          ? `${name}, from ${startTime}`
          : last
            ? `${name}, to ${availability.returnTime}`
            : name;
    return { date: day.date, label, free: `${day.free} of ${availability.itemCount} free` };
  });
}

/** "Thu 17 Dec". */
export function shortDay(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** "Thu 17 Dec 09:00 → Sat 19 Dec 09:00", or "Tue 15 Dec · 09:00 – 13:00" within a day. */
export function rentalSpan(r: {
  localDate: string;
  localTime: string;
  returnDate: string;
  returnTime: string;
}): string {
  return r.localDate === r.returnDate
    ? `${shortDay(r.localDate)} · ${r.localTime} – ${r.returnTime}`
    : `${shortDay(r.localDate)} ${r.localTime} → ${shortDay(r.returnDate)} ${r.returnTime}`;
}

/** "1 guest", "5 guests": a rental counts its party as guests (decision 8). */
export function guestsLabel(guests: number): string {
  return `${guests} ${guests === 1 ? 'guest' : 'guests'}`;
}
