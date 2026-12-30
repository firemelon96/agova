import {
  minuteToTimeInput,
  nightsBetween,
  type AccommodationSettings,
  type Booking,
  type BookingPriceLine,
  type RentalOutage,
  type RentalOutageClash,
  type StayAvailability,
} from '@agova/validation';
import { refundUntil, stayRefundDue } from '@agova/booking';
import { seasonPeriodLabel, shortMoney } from './accommodation';
import { addDays, formatLocalDate } from './departures';
import { formatMoney } from './services';
import { itemsOutOn, shortDate, type ClashWords } from './rental-outages';

// Booking a room for some nights, closed nights and rooms out of use (ADR-0022): what the boards
// StayNewBooking, StayNewBookingReview, StayBookingDetail, StayService and StayBlock say. The API
// checks everything again.

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const STAY_BOOKING_STEPS = [
  { id: 'room', title: 'Room' },
  { id: 'nights', title: 'Nights and guests' },
  { id: 'guest', title: 'Guest' },
  { id: 'review', title: 'Review' },
] as const;
export type StayBookingStepId = (typeof STAY_BOOKING_STEPS)[number]['id'];

/** "Step 2 of 4." */
export function stayStepCounter(id: StayBookingStepId): string {
  const index = STAY_BOOKING_STEPS.findIndex((s) => s.id === id);
  return `Step ${index + 1} of ${STAY_BOOKING_STEPS.length}.`;
}

export const nightsLabel = (nights: number) => count(nights, 'night');
export const roomCountLabel = (rooms: number) => count(rooms, 'room');

/** "3 adults", "2 adults, 1 child". Infants are not counted (decision 7). */
export function stayPartyLabel(party: { adults: number; children: number }): string {
  const adults = count(party.adults, 'adult');
  return party.children > 0 ? `${adults}, ${count(party.children, 'child', 'children')}` : adults;
}

/** "3 adults (2 included, 1 extra)": what the booking was charged for, from its price lines. */
export function stayGuestsLine(
  b: { adults: number; children: number; price: { lines: readonly BookingPriceLine[] } },
  nights: number,
): string {
  const line = b.price.lines.find((l) => l.kind === 'EXTRA_ADULT');
  const extra = line && nights > 0 ? Math.round(line.quantity / nights) : 0;
  const adults = count(b.adults, 'adult');
  const party = stayPartyLabel(b);
  return extra === 0
    ? party
    : party.replace(adults, `${adults} (${b.adults - extra} included, ${extra} extra)`);
}

/** "₱3,000 a night · 2 adults included, 3 guests at most". */
export function stayChoiceLine(
  a: Pick<AccommodationSettings, 'nightlyPrice' | 'adultsIncluded' | 'guestsPerRoom'>,
  currency: string,
): string {
  return `${shortMoney(a.nightlyPrice, currency)} a night · ${count(a.adultsIncluded, 'adult')} included, ${count(a.guestsPerRoom, 'guest')} at most`;
}

/** The check-out to offer once a check-in is picked: kept if it still works. */
export function checkOutFor(checkIn: string, checkOut: string, minNights: number): string {
  return checkOut !== '' && nightsBetween(checkIn, checkOut) >= minNights
    ? checkOut
    : addDays(checkIn, minNights);
}

/** "Fri 18", as a night's card says it; "Fri 18 Dec" with its month. */
export function nightName(night: string, month = false): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    ...(month && { month: 'short' }),
  }).format(new Date(`${night}T00:00:00Z`));
}

/** The free-rooms heading: whether the rooms asked for fit (StayNewBooking board). */
export function stayFreeHeadline(
  availability: StayAvailability,
  wanted: number,
  isHouse = false,
): { text: string; fits: boolean } {
  const { free, nights } = availability;
  const closed = nights.filter((n) => n.closed);
  if (closed[0]) {
    const more = closed.length - 1;
    return {
      text: `Closed on the night of ${nightName(closed[0].night, true)}${more > 0 ? ` and ${more} more` : ''}`,
      fits: false,
    };
  }
  const stay = nights.length === 1 ? 'this night' : `all ${nights.length} nights`;
  if (isHouse && availability.roomCount === 1) {
    return { text: `The house is ${free === 0 ? 'not ' : ''}free for ${stay}`, fits: free > 0 };
  }
  if (free === 0) return { text: `No room is free for ${stay}`, fits: false };
  const text = `${count(free, 'room is', 'rooms are')} free for ${stay}`;
  return free >= wanted
    ? { text, fits: true }
    : { text: `Only ${text}, fewer than the ${wanted} asked for`, fits: false };
}

/** What a night's card says: "1 of 2 free", or for one house "Free" or "Taken". */
export function nightFreeLabel(
  night: StayAvailability['nights'][number],
  roomCount: number,
  isHouse: boolean,
): string {
  if (night.closed) return 'Closed';
  if (isHouse && roomCount === 1) return night.free > 0 ? 'Free' : 'Taken';
  return `${night.free} of ${roomCount} free`;
}

export interface StayPriceRow {
  label: string;
  /** The season that set the price, for staff. */
  season: string | null;
  amount: number;
}

/** One row for each night, then the extra adults (StayNewBooking and StayBookingDetail boards). */
export function nightRows(lines: readonly BookingPriceLine[], currency: string): StayPriceRow[] {
  return lines.map((l) => ({
    label:
      l.kind === 'NIGHT' && l.night
        ? `${nightName(l.night, true)}${l.quantity > 1 ? ` · ${count(l.quantity, 'room')} × ${shortMoney(l.unitAmount, currency)}` : ''}`
        : extraAdultLabel(l, currency),
    season: l.season ?? null,
    amount: l.amount,
  }));
}

/** Nights at one price together: "2 nights × ₱3,000" (StayNewBookingReview board). */
export function groupedRows(lines: readonly BookingPriceLine[], currency: string): StayPriceRow[] {
  const groups = new Map<string, { line: BookingPriceLine; nights: number }>();
  const rows: StayPriceRow[] = [];
  for (const line of lines) {
    if (line.kind !== 'NIGHT') continue;
    const key = `${line.unitAmount}|${line.season ?? ''}`;
    const group = groups.get(key);
    if (group) group.nights += 1;
    else groups.set(key, { line, nights: 1 });
  }
  for (const { line, nights } of groups.values()) {
    const rooms = line.quantity > 1 ? `${count(line.quantity, 'room')} × ` : '';
    rows.push({
      label: `${rooms}${nightsLabel(nights)} × ${shortMoney(line.unitAmount, currency)}`,
      season: line.season ?? null,
      amount: nights * line.amount,
    });
  }
  for (const line of lines) {
    if (line.kind === 'NIGHT') continue;
    rows.push({ label: extraAdultLabel(line, currency), season: null, amount: line.amount });
  }
  return rows;
}

/** "1 extra adult × 3 nights × ₱500". */
function extraAdultLabel(line: BookingPriceLine, currency: string): string {
  return `${line.label} × ${shortMoney(line.unitAmount, currency)}`;
}

/** What staff tell the guest about a deposit; null where none is asked for. */
export function refundTerms(refundDays: number | null): string | null {
  if (refundDays === null) return null;
  return refundDays === 0
    ? 'Tell them the deposit is returned only if they cancel by the check-in date.'
    : `Tell them the deposit is returned only if they cancel at least ${count(refundDays, 'day')} before check-in.`;
}

/**
 * What of the guest's deposit is due back when a stay is cancelled on the local date `on` (decision
 * 10), for staff, who send the refund themselves. Who cancels is not saved, so a late cancellation
 * says both cases. Null when no deposit money is with the business.
 */
export function refundDueLine(
  b: Pick<Booking, 'stay' | 'depositAmount' | 'payment' | 'currency'>,
  on: string,
  cancelled: boolean,
): string | null {
  const { stay, depositAmount, payment } = b;
  if (!stay || stay.refundDays === null || depositAmount === null) return null;
  const kept = Math.min(depositAmount, payment.paidAmount - payment.refundedAmount);
  if (kept <= 0) return null;
  const terms = { checkIn: stay.checkIn, refundDays: stay.refundDays };
  const amount = formatMoney(kept, b.currency);
  const until = formatLocalDate(refundUntil(stay.checkIn, stay.refundDays));
  if (stayRefundDue(kept, terms, on, 'GUEST') === kept) {
    return `The guest’s deposit of ${amount} is due back in full: cancelling by ${until} returns it.`;
  }
  return cancelled
    ? `Cancelled after ${until}: the deposit of ${amount} is due back only if your business cancelled. If the guest cancelled, you keep it.`
    : `It is after ${until}: if your business cancels, the deposit of ${amount} is due back in full. If the guest cancels, you keep it.`;
}

type Stay = NonNullable<Booking['stay']>;

/** "Garden room × 1". */
export const stayName = (s: Pick<Stay, 'serviceName' | 'rooms'>) => `${s.serviceName} × ${s.rooms}`;

/** "18 – 21 Dec 2026", "30 Dec 2026 – 2 Jan 2027". */
export function staySpan(s: Pick<Stay, 'checkIn' | 'checkOut'>): string {
  const bare = (date: string) => formatLocalDate(date).replace(/^\w+, /, '');
  const from =
    s.checkIn.slice(0, 7) === s.checkOut.slice(0, 7)
      ? String(Number(s.checkIn.slice(8)))
      : s.checkIn.slice(0, 4) === s.checkOut.slice(0, 4)
        ? bare(s.checkIn).replace(/ \d{4}$/, '')
        : bare(s.checkIn);
  return `${from} – ${bare(s.checkOut)}`;
}

/** "Fri, 18 Dec 2026 · from 14:00" and "Mon, 21 Dec 2026 · by 11:00". */
export const checkInLine = (date: string, minute: number) =>
  `${formatLocalDate(date)} · from ${minuteToTimeInput(minute)}`;
export const checkOutLine = (date: string, minute: number) =>
  `${formatLocalDate(date)} · by ${minuteToTimeInput(minute)}`;

/** "1 room · nights of 21 to 22 Dec 2026", or "… · from the night of …" with no last night. */
export function roomsOutLabel(o: Pick<RentalOutage, 'count' | 'startDate' | 'lastDate'>): string {
  const nights =
    o.lastDate === null
      ? `from the night of ${formatLocalDate(o.startDate)}, until further notice`
      : seasonPeriodLabel({ firstNight: o.startDate, lastNight: o.lastDate }).replace(/^N/, 'n');
  return `${roomCountLabel(o.count)} · ${nights}`;
}

/**
 * What taking `rooms` out for these nights leaves (StayBlock board), on the night with the most
 * out. Null when more would be out than there are: the API then says why not.
 */
export function roomsLeftLine({
  outages,
  roomCount,
  rooms,
  firstNight,
  lastNight,
}: {
  outages: readonly RentalOutage[];
  roomCount: number;
  rooms: number;
  firstNight: string;
  lastNight: string;
}): { out: string; left: string } | null {
  if (firstNight === '' || lastNight === '' || lastNight < firstNight || rooms < 1) return null;
  // The number out changes only where an outage starts.
  const starts = outages.map((o) => o.startDate).filter((d) => d > firstNight && d <= lastNight);
  const already = Math.max(...[firstNight, ...starts].map((d) => itemsOutOn(outages, d)));
  const out = already + rooms;
  if (out > roomCount) return null;
  const left = roomCount - out;
  return {
    out: `${out} of ${count(roomCount, 'room')} ${out === 1 ? 'is' : 'are'} out of use on these nights.`,
    left: left === 0 ? 'None can be booked here.' : `${left} can still be booked here.`,
  };
}

/** A refusal in nights and rooms, without times. */
export const ROOM_CLASH_WORDS: ClashWords = {
  headline: (clash: RentalOutageClash) => {
    const night = `on the night of ${shortDate(clash.localDate)}`;
    return clash.free === 0
      ? `No room is free ${night}.`
      : `Only ${count(clash.free, 'room is', 'rooms are')} free ${night}.`;
  },
  booking: (b) =>
    [
      roomCountLabel(b.count),
      ...(b.status === 'PENDING' ? ['Pending'] : []),
      staySpan({ checkIn: b.localDate, checkOut: b.returnDate }),
    ].join(' · '),
  lastDate: (date) => `Make ${shortDate(date)} the last night`,
};
