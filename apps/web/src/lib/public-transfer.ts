import { departureKey, hasPrivateOption, localDateSchema } from '@agova/validation';
import type { PublicDeparture, PublicService } from '@agova/validation';
import { shortMoney } from './accommodation';
import { partyLabel } from './bookings';
import { addDays, formatLocalDate } from './departures';
import { groupTooLarge, partyTooLarge } from './public-availability';

// A transfer's own page (boards TransferGuest and TransferGuestDesktop, 2026-12-30): who is going,
// the week's trips, shared seats or the whole vehicle, then the price. Pure: the API decides what
// can be booked, and checks again when the booking is made.

/** Days of the timetable shown at once. */
export const TIMETABLE_DAYS = 7;

/** Days of trips asked of the API at once: its most (PUBLIC_DEPARTURE_RANGE_MAX_DAYS). */
export const TRIPS_AHEAD = 31;

export interface TransferGroup {
  adults: number;
  children: number;
  infants: number;
  /** The whole vehicle, not shared seats. */
  whole: boolean;
}

export interface TransferPick extends TransferGroup {
  /** The trip chosen, as `departureKey` names it. */
  departure: string | null;
}

type Query = Record<string, string | string[] | undefined>;
type Takes = Pick<PublicService, 'joinerEnabled' | 'childPrice' | 'infantPrice'>;

export const peopleIn = (g: TransferGroup): number => g.adults + g.children + g.infants;

/** "2 adults", or "Whole vehicle, 2 people". */
export function groupLine(group: TransferGroup): string {
  const people = peopleIn(group);
  return group.whole
    ? `Whole vehicle, ${people} ${people === 1 ? 'person' : 'people'}`
    : partyLabel(group);
}

/** A private-only transfer takes every age (ADR-0014 decision 2); others, the ages with a price. */
export const takesChildren = (s: Takes) => !s.joinerEnabled || s.childPrice !== null;
export const takesInfants = (s: Takes) => !s.joinerEnabled || s.infantPrice !== null;

/**
 * Whether guests book the whole vehicle online: only with a deposit (ADR-0014 decision 6);
 * otherwise they book it with the business.
 */
export const wholeOnline = (
  s: Parameters<typeof hasPrivateOption>[0] &
    Pick<PublicService, 'depositPercent' | 'confirmationMode'>,
) => hasPrivateOption(s) && s.depositPercent !== null && s.confirmationMode === 'INSTANT';

/** The group in a page's address. Anything it does not say, or says wrongly, is one adult. */
export function readTransferGroup(
  query: Query,
  service: Takes & Parameters<typeof wholeOnline>[0],
): TransferGroup {
  const count = (key: string, min: number) => {
    const value = query[key];
    return typeof value === 'string' && /^\d{1,3}$/.test(value)
      ? Math.max(min, Number(value))
      : min;
  };
  return {
    adults: count('adults', 1),
    children: takesChildren(service) ? count('children', 0) : 0,
    infants: takesInfants(service) ? count('infants', 0) : 0,
    // The other way's page may not take it online: its shared seats are chosen then.
    whole: !service.joinerEnabled || (query['whole'] === '1' && wholeOnline(service)),
  };
}

export function transferGroupQuery(group: TransferGroup): Record<string, string> {
  return {
    adults: String(group.adults),
    ...(group.children > 0 ? { children: String(group.children) } : {}),
    ...(group.infants > 0 ? { infants: String(group.infants) } : {}),
    ...(group.whole ? { whole: '1' } : {}),
  };
}

/** The choices as the address keeps them, for this page and the booking form. */
export function transferPickQuery(
  pick: TransferPick,
  trip: Pick<PublicDeparture, 'localDate'> | null,
): string {
  return new URLSearchParams({
    ...(pick.departure !== null && trip !== null
      ? { departure: pick.departure, date: trip.localDate }
      : {}),
    ...transferGroupQuery(pick),
  }).toString();
}

/** The date the page's address asks for, if it can be booked. */
export function askedDate(query: Query, today: string, last: string): string | null {
  const parsed = localDateSchema.safeParse(query['date']);
  return parsed.success && parsed.data >= today && parsed.data <= last ? parsed.data : null;
}

/** Why this group cannot book this trip online in this way, or null when it can. */
export function cannotTake(
  service: Pick<PublicService, 'joinerEnabled'>,
  trip: PublicDeparture,
  group: TransferGroup,
): string | null {
  if (trip.closed || trip.seatsLeft <= 0) return 'full';
  if (group.whole) {
    if (trip.privateOnline) return groupTooLarge(trip, peopleIn(group), true);
    return trip.privateAvailable
      ? 'the whole vehicle is booked with the business'
      : 'not free for your group only';
  }
  if (!service.joinerEnabled) return 'whole vehicle only';
  if (trip.onlineSeatsLeft <= 0) return 'contact the business to book';
  return partyTooLarge(trip, peopleIn(group));
}

const seats = (n: number) => `${n} ${n === 1 ? 'seat' : 'seats'}`;

export interface TimetableCell {
  date: string;
  time: string;
  trip: PublicDeparture | null;
  /** The seats left, "Full", or "–" when nothing leaves then. */
  text: string;
  /** For screen readers: the day, the time and why it cannot be chosen. */
  label: string;
  open: boolean;
}

/** The week from `from`: one row for each time something leaves, one cell for each day. */
export function timetable(
  service: Pick<PublicService, 'joinerEnabled'>,
  trips: readonly PublicDeparture[],
  from: string,
  last: string,
  group: TransferGroup,
): { days: string[]; rows: { time: string; cells: TimetableCell[] }[] } {
  const days: string[] = [];
  for (let i = 0; i < TIMETABLE_DAYS; i++) {
    const day = addDays(from, i);
    if (day <= last) days.push(day);
  }
  const shown = trips.filter((t) => days.includes(t.localDate));
  const times = [...new Set(shown.map((t) => t.localTime))].sort();
  return {
    days,
    rows: times.map((time) => ({
      time,
      cells: days.map((date) => {
        const trip = shown.find((t) => t.localDate === date && t.localTime === time) ?? null;
        const at = `${formatLocalDate(date)} at ${time}`;
        if (trip === null) {
          return { date, time, trip, text: '–', label: `${at}: no trip`, open: false };
        }
        const why = cannotTake(service, trip, group);
        if (why === 'full') {
          return { date, time, trip, text: 'Full', label: `${at}: full`, open: false };
        }
        const left = `${at}: ${seats(trip.seatsLeft)} left`;
        return {
          date,
          time,
          trip,
          text: String(trip.seatsLeft),
          label: why === null ? left : `${left}, ${why}`,
          open: why === null,
        };
      }),
    })),
  };
}

/** The first trip that takes the group: from `after` on, else before it. Trips are in order. */
export function firstTripFor(
  service: Pick<PublicService, 'joinerEnabled'>,
  trips: readonly PublicDeparture[],
  group: TransferGroup,
  after: string | null = null,
): PublicDeparture | null {
  const fits = trips.filter((t) => cannotTake(service, t, group) === null);
  return (after === null ? null : fits.find((t) => t.startsAt >= after)) ?? fits[0] ?? null;
}

/**
 * The choices after a change of group or way: the same trip while it takes them, else the next one
 * that does, else none. `moved` says the trip changed, so the page can tell the guest.
 */
export function settlePick(
  service: Pick<PublicService, 'joinerEnabled'>,
  trips: readonly PublicDeparture[],
  current: TransferPick,
  group: TransferGroup,
): { pick: TransferPick; moved: PublicDeparture | null } {
  const trip = trips.find((t) => departureKey(t) === current.departure) ?? null;
  if (trip && cannotTake(service, trip, group) === null) {
    return { pick: { ...group, departure: current.departure }, moved: null };
  }
  const next = firstTripFor(service, trips, group, trip?.startsAt ?? null);
  return {
    pick: { ...group, departure: next ? departureKey(next) : null },
    moved: trip ? next : null,
  };
}

/**
 * The choices the page opens with: the trip asked for, else the first that takes the group. A date
 * asked for without a trip that does chooses nothing, rather than another day unasked.
 */
export function openingPick(
  service: Parameters<typeof readTransferGroup>[1],
  trips: readonly PublicDeparture[],
  query: Query,
  date: string | null,
): TransferPick {
  const group = readTransferGroup(query, service);
  const onDate = date === null ? trips : trips.filter((t) => t.localDate === date);
  const asked = onDate.find((t) => departureKey(t) === query['departure']);
  const trip =
    asked && cannotTake(service, asked, group) === null
      ? asked
      : firstTripFor(service, onDate, group);
  return { ...group, departure: trip ? departureKey(trip) : null };
}

/** "₱700 an adult, ₱500 a child", for shared seats. */
export function sharedPriceLine(
  service: Pick<PublicService, 'adultPrice' | 'childPrice' | 'infantPrice'>,
  currency: string,
): string {
  const each = (price: number | null, who: string) =>
    price === null
      ? []
      : [price === 0 ? `free for ${who}` : `${shortMoney(price, currency)} ${who}`];
  return [
    ...each(service.adultPrice, 'an adult'),
    ...each(service.childPrice, 'a child'),
    ...each(service.infantPrice, 'an infant'),
  ].join(', ');
}

/** "₱6,500 up to 6 people, ₱8,000 up to 12", or the one price for the whole vehicle. */
export function wholePriceLine(
  service: Pick<PublicService, 'privatePrice' | 'privateTiers'>,
  currency: string,
): string {
  if (service.privatePrice !== null) return `${shortMoney(service.privatePrice, currency)} a trip`;
  return service.privateTiers
    .map((t, i) => {
      const people = i > 0 ? '' : t.upTo === 1 ? ' person' : ' people';
      return `${shortMoney(t.amount, currency)} up to ${t.upTo}${people}`;
    })
    .join(', ');
}

/** The most seats drawn one by one; a larger vehicle, such as a ferry, is told in words. */
export const SEATS_DRAWN_MAX = 30;

export type Seat = 'taken' | 'yours' | 'free';

/** The vehicle's seats: counted, not places to choose. Null when there are too many to draw. */
export function seatPicture(
  trip: Pick<PublicDeparture, 'capacity' | 'seatsLeft'> | null,
  yours: number,
): { seats: Seat[]; label: string } | null {
  if (trip === null || trip.capacity === null || trip.capacity > SEATS_DRAWN_MAX) return null;
  const taken = trip.capacity - trip.seatsLeft;
  const mine = Math.min(yours, trip.seatsLeft);
  return {
    seats: Array.from({ length: trip.capacity }, (_, i) =>
      i < taken ? 'taken' : i < taken + mine ? 'yours' : 'free',
    ),
    label:
      mine === trip.capacity
        ? `All ${trip.capacity} seats for your group`
        : `${taken} of ${trip.capacity} seats taken${mine > 0 ? `, ${mine} for you` : ''}`,
  };
}

/** A published transfer the other way of this route (ADR-0020: a return is its own booking). */
export function oppositeRoute<
  T extends Pick<PublicService, 'id' | 'kind' | 'routeFrom' | 'routeTo'>,
>(services: readonly T[], from: string | null, to: string | null): T | null {
  const same = (a: string | null, b: string | null) =>
    a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();
  return (
    services.find((s) => s.kind === 'TRANSFER' && same(s.routeFrom, to) && same(s.routeTo, from)) ??
    null
  );
}
