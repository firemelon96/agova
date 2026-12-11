import type { BookingStatus } from '@agova/validation';

/**
 * Statuses whose bookings hold seats on their departure. A departure's `seatsTaken` is the sum
 * of `seatsHeld` over its bookings in these statuses; cancelling or expiring gives them back.
 * Completed and no-show bookings keep theirs: the trip has run.
 */
export const SEAT_HOLDING_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'COMPLETED',
  'NO_SHOW',
] as const satisfies readonly BookingStatus[];

/** Statuses a booking can still be cancelled from. */
export const CANCELLABLE_STATUSES = [
  'PENDING',
  'CONFIRMED',
] as const satisfies readonly BookingStatus[];

/** Statuses that can be marked COMPLETED or NO_SHOW once the departure has started. */
export const ATTENDANCE_STATUSES = [
  'CONFIRMED',
  'COMPLETED',
  'NO_SHOW',
] as const satisfies readonly BookingStatus[];

/**
 * Statuses whose guest details and notes staff can still edit (owner decision, 2026-12-09): every
 * booking that holds its seats. Cancelled and expired bookings are kept as they ended.
 */
export const EDITABLE_STATUSES = SEAT_HOLDING_STATUSES;

/** Seats a booking holds (rule 2: infants take a seat): its people, or every seat if private. */
export function seatsFor(
  party: { adults: number; children: number; infants: number; isPrivate: boolean },
  capacity: number,
): number {
  return party.isPrivate ? capacity : party.adults + party.children + party.infants;
}
