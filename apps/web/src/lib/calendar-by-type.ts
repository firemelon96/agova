import type { BookingStatus, Departure, Service, ServiceKind } from '@agova/validation';
import { type DepartureBooking as Booking } from './bookings';
import { holdsSeats } from './calendar';
import { addDays } from './departures';
import { BOOKING_TYPES, type ServiceTypeInfo } from './service-types';

// Bookings Week and Month by type (owner decisions, 2026-12-22; boards TypeBookingsWeek,
// TypeBookingsMonth and their phone boards): the calendar shows what runs, each tour departure
// and transfer trip with its seats, grouped by type, instead of each booking as an event. Seats
// come from the departures; guest counts and names from the bookings that hold seats. Pure
// functions.

/** A booking as the day panel lists it under its departure. */
export interface SlotBooking {
  id: string;
  guestName: string;
  people: number;
  status: BookingStatus;
}

/**
 * What a departure's cell says: seats open, full, booked as the whole group or vehicle, closed
 * (a closed date, or held by a private package of the tour), or none to sell.
 */
export type SlotState = 'open' | 'full' | 'whole' | 'closed';

/** One departure or open date (ADR-0015) as the calendar draws it. */
export interface Slot {
  /** The departure's id, or `open|<serviceId>|<startsAt>` for an open date without a row. */
  key: string;
  /** Null for an open date with no row yet: nothing is booked on it. */
  departureId: string | null;
  serviceId: string;
  serviceName: string;
  kind: ServiceKind;
  localDate: string;
  localTime: string;
  periodName: string | null;
  capacity: number;
  seatsTaken: number;
  state: SlotState;
  /** More than 1 for a package (ADR-0014): drawn on its first day only. */
  days: number;
  /** Bookings holding seats on it, by guest name. */
  bookings: SlotBooking[];
  /** People on those bookings. */
  guests: number;
}

function slotState(d: Departure): SlotState {
  if (d.dateClosed || d.closedByPackage) return 'closed';
  if (d.isPrivate) return 'whole';
  return d.seatsLeft <= 0 ? 'full' : 'open';
}

/**
 * The slots of these departures, cancelled ones left out (their bookings are cancelled too), each
 * with the bookings that hold its seats, in date and time order.
 */
export function toSlots(
  departures: readonly Departure[],
  bookings: readonly Booking[],
  packageDays: Readonly<Record<string, number>> = {},
): Slot[] {
  const byDeparture = new Map<string, Booking[]>();
  for (const b of bookings) {
    if (!holdsSeats(b.status)) continue;
    const list = byDeparture.get(b.departure.id) ?? [];
    list.push(b);
    byDeparture.set(b.departure.id, list);
  }
  return departures
    .filter((d) => d.status === 'SCHEDULED')
    .map((d): Slot => {
      const held = (d.id ? (byDeparture.get(d.id) ?? []) : [])
        .map((b) => ({
          id: b.id,
          guestName: b.guest.name,
          people: b.adults + b.children + b.infants,
          status: b.status,
        }))
        .sort((a, b) => a.guestName.localeCompare(b.guestName) || a.id.localeCompare(b.id));
      return {
        key: d.id ?? `open|${d.serviceId}|${d.startsAt}`,
        departureId: d.id,
        serviceId: d.serviceId,
        serviceName: d.serviceName,
        kind: d.serviceKind,
        localDate: d.localDate,
        localTime: d.localTime,
        periodName: d.periodName,
        capacity: d.capacity,
        seatsTaken: d.seatsTaken,
        state: slotState(d),
        days: packageDays[d.serviceId] ?? 1,
        bookings: held,
        guests: held.reduce((n, b) => n + b.people, 0),
      };
    })
    .sort(
      (a, b) =>
        a.localDate.localeCompare(b.localDate) ||
        a.localTime.localeCompare(b.localTime) ||
        a.serviceName.localeCompare(b.serviceName) ||
        a.key.localeCompare(b.key),
    );
}

/** A slot's seats in a cell: "11/20", "Full", "Whole vehicle", "Closed". */
export function slotSeats(slot: Slot): string {
  switch (slot.state) {
    case 'closed':
      return 'Closed';
    case 'whole':
      return slot.kind === 'TRANSFER' ? 'Whole vehicle' : 'Private';
    case 'full':
      return 'Full';
    default:
      return `${slot.seatsTaken}/${slot.capacity}`;
  }
}

/** A slot for screen readers and tooltips: "06:00, Island hopping, 11 of 20 seats booked". */
export function slotLabel(slot: Slot): string {
  const seats =
    slot.state === 'closed'
      ? 'closed: no new bookings'
      : slot.state === 'whole'
        ? slot.kind === 'TRANSFER'
          ? 'booked as the whole vehicle'
          : 'booked as a private trip'
        : slot.state === 'full'
          ? `full, ${slot.capacity} seats`
          : `${slot.seatsTaken} of ${slot.capacity} seats booked`;
  return [
    slot.localTime,
    slot.serviceName,
    ...(slot.days > 1 ? [`${slot.days} days`] : []),
    seats,
    ...(slot.bookings.length === 1 && slot.bookings[0] ? [slot.bookings[0].guestName] : []),
  ].join(', ');
}

/** A service's row in the week. */
export interface WeekRow {
  serviceId: string;
  name: string;
  /** Under the name: a transfer's route, or a tour's seats. */
  line: string;
  /** The row's slots on each day of the week, in time order. */
  days: Slot[][];
  /** The row's slots as bars across the days they run, a package over each of its days. */
  bars: WeekBar[];
  /**
   * Each day's closure of the service (ADR-0015): its note, '' without one, or null when open.
   * A closed day has no open dates, so this is how it shows.
   */
  closed: (string | null)[];
}

/**
 * The days a slot shows on: each day of a package that people are booked on, so the month and
 * the phone week show the trip on every day it runs. A package date nobody has booked shows on its
 * first day only, so a package open every day does not fill each day with empty trips.
 */
export function runDays(slot: Slot): number {
  return slot.seatsTaken > 0 || slot.bookings.length > 0 ? Math.max(1, slot.days) : 1;
}

/** The trip's days on `day`: "3 days" on its first day, "Day 2 of 3" after; '' for one day. */
export function tripDayText(slot: Slot, day: string): string {
  if (slot.days <= 1) return '';
  if (day <= slot.localDate) return `${slot.days} days`;
  const nth =
    Math.round(
      (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${slot.localDate}T00:00:00Z`)) / 86_400_000,
    ) + 1;
  return `Day ${nth} of ${slot.days}`;
}

/** A slot drawn across the week's columns: a package spans its days, as far as the week goes. */
export interface WeekBar {
  slot: Slot;
  /** The first column it fills, 0 for the week's first day. */
  start: number;
  /** How many columns it fills, at least 1. */
  span: number;
  /** It set off before the week's first day. */
  fromBefore: boolean;
  /** It runs on after the week's last day. */
  goesOn: boolean;
}

/**
 * The slots that run on any of `days` as bars, in date and time order. A package that set off
 * before the first day starts at column 0; one that goes on past the last day stops there.
 */
export function weekBars(slots: readonly Slot[], days: readonly string[]): WeekBar[] {
  const first = days[0];
  const last = days.at(-1);
  if (first === undefined || last === undefined) return [];
  return slots.flatMap((slot): WeekBar[] => {
    const end = addDays(slot.localDate, runDays(slot) - 1);
    if (end < first || slot.localDate > last) return [];
    const start = slot.localDate < first ? 0 : days.indexOf(slot.localDate);
    const stop = end > last ? days.length - 1 : days.indexOf(end);
    if (start < 0 || stop < start) return [];
    return [
      {
        slot,
        start,
        span: stop - start + 1,
        fromBefore: slot.localDate < first,
        goesOn: end > last,
      },
    ];
  });
}

/** Each tour's closed dates in the range shown, by service id: date to note ('' for none). */
export type ClosedByService = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface WeekGroup {
  type: ServiceTypeInfo;
  rows: WeekRow[];
}

/**
 * The week by type (TypeBookingsWeek board): a group per type the services have, in the types'
 * order, and a row per service, by name. Archived services get a row only with something on.
 */
export function weekGroups(
  services: readonly Pick<
    Service,
    'id' | 'name' | 'kind' | 'status' | 'defaultCapacity' | 'routeFrom' | 'routeTo'
  >[],
  slots: readonly Slot[],
  days: readonly string[],
  closedDates: ClosedByService = {},
): WeekGroup[] {
  const shown = services.filter(
    (s) => s.status !== 'ARCHIVED' || slots.some((slot) => slot.serviceId === s.id),
  );
  return BOOKING_TYPES.map((type) => ({
    type,
    rows: shown
      .filter((s) => s.kind === type.kind)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((s): WeekRow => ({
        serviceId: s.id,
        name: s.name,
        line:
          s.kind === 'TRANSFER' && s.routeFrom && s.routeTo
            ? `${s.routeFrom} to ${s.routeTo}`
            : `${s.defaultCapacity} seats`,
        days: days.map((day) =>
          slots.filter((slot) => slot.serviceId === s.id && slot.localDate === day),
        ),
        bars: weekBars(
          slots.filter((slot) => slot.serviceId === s.id),
          days,
        ),
        closed: days.map((day) => closedDates[s.id]?.[day] ?? null),
      })),
  })).filter((group) => group.rows.length > 0);
}

/** What a month day says of one type (TypeBookingsMonth board). */
export interface DayTypeSummary {
  kind: ServiceKind;
  /** Departures or trips on, closed ones left out. */
  count: number;
  /** People booked on them. */
  guests: number;
  /** One of them is full, or booked whole. */
  full: boolean;
  /** Every departure of the type that day is closed. */
  closed: boolean;
}

/**
 * Each type's summary for a day, in the types' order; a type with nothing that day is left out.
 * `closedKinds` are the types with a service closed that day (ADR-0015), which then has no slot.
 */
export function daySummary(
  slots: readonly Slot[],
  closedKinds: readonly ServiceKind[] = [],
): DayTypeSummary[] {
  return BOOKING_TYPES.flatMap((type) => {
    const ofType = slots.filter((s) => s.kind === type.kind);
    if (ofType.length === 0) {
      return closedKinds.includes(type.kind)
        ? [{ kind: type.kind, count: 0, guests: 0, full: false, closed: true }]
        : [];
    }
    const on = ofType.filter((s) => s.state !== 'closed');
    return [
      {
        kind: type.kind,
        count: on.length,
        guests: on.reduce((n, s) => n + s.guests, 0),
        full: on.some((s) => s.state === 'full' || s.state === 'whole'),
        closed: on.length === 0,
      },
    ];
  });
}

/** A day summary's words: "2 · 8 guests", "1 · Full", "Closed"; "1 pick-up" for transfers. */
export function summaryText(summary: DayTypeSummary): string {
  if (summary.closed) return 'Closed';
  if (summary.kind === 'TRANSFER') {
    return `${summary.count} ${summary.count === 1 ? 'pick-up' : 'pick-ups'}`;
  }
  if (summary.full && summary.count === 1) return '1 · Full';
  return `${summary.count} · ${summary.guests} ${summary.guests === 1 ? 'guest' : 'guests'}`;
}

/**
 * The slots of each date, by date: a booked package on each day it runs (see runDays), each day's
 * slots in date and time order.
 */
export function slotsByDay(slots: readonly Slot[]): Map<string, Slot[]> {
  const byDay = new Map<string, Slot[]>();
  for (const slot of slots) {
    for (let i = 0; i < runDays(slot); i++) {
      const day = addDays(slot.localDate, i);
      const list = byDay.get(day) ?? [];
      list.push(slot);
      byDay.set(day, list);
    }
  }
  return byDay;
}

/**
 * A day's panel (owner decision, 2026-12-22): its slots grouped by type, in time order, with the
 * slot picked first in its group.
 */
export function dayPanel(
  slots: readonly Slot[],
  first: string | null = null,
): { type: ServiceTypeInfo; slots: Slot[] }[] {
  return BOOKING_TYPES.map((type) => ({
    type,
    slots: slots
      .filter((s) => s.kind === type.kind)
      .sort((a, b) => Number(b.key === first) - Number(a.key === first)),
  })).filter((group) => group.slots.length > 0);
}

/** "8 bookings · 2 types" over a day's slots. */
export function dayCountText(slots: readonly Slot[]): string {
  const bookings = slots.reduce((n, s) => n + s.bookings.length, 0);
  const types = new Set(slots.map((s) => s.kind)).size;
  return `${bookings} ${bookings === 1 ? 'booking' : 'bookings'} · ${types} ${types === 1 ? 'type' : 'types'}`;
}
