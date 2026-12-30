import { heldWords, refundUntil } from '@agova/booking';
import { minuteToTimeInput } from '@agova/validation';
import type { GuestBooking, PublicDeparture, PublicService } from '@agova/validation';
import type { RequestState } from './booking-requests';
import { formatInstant } from './bookings';
import { formatLocalDate } from './departures';
import type { DepositState } from './payments';
import { formatMoney } from './services';

/** How a guest's booking ends: paid deposit, a request the business answers, or paid on the day. */
export type GuestBookingKind = 'deposit' | 'request' | 'pay-on-day';

export function guestBookingKind(
  service: Pick<PublicService, 'confirmationMode' | 'depositPercent'>,
): GuestBookingKind {
  if (service.confirmationMode === 'ON_REQUEST') return 'request';
  return service.depositPercent === null ? 'pay-on-day' : 'deposit';
}

export interface GuestBookingStep {
  label: string;
  /** The line under the label on wide pages: the departure for the first step. */
  detail: string;
}

/**
 * The booking form's steps, as the "Book a trip" design shows them (Trip and date, Your details,
 * Pay deposit, Confirmed). The form is the second. A request ends when it is sent, and a booking
 * paid on the day when it is made: neither has a payment step.
 */
export function guestBookingSteps(
  kind: GuestBookingKind,
  when: string,
  what: 'trip' | 'rental' | 'stay' = 'trip',
): GuestBookingStep[] {
  const first = [
    {
      label: { trip: 'Trip and date', rental: 'Rental and dates', stay: 'Nights and guests' }[what],
      detail: when,
    },
    { label: 'Your details', detail: 'Guests and contact' },
  ];
  if (kind === 'request') return [...first, { label: 'Request sent', detail: 'Your reference' }];
  if (kind === 'pay-on-day') return [...first, { label: 'Booked', detail: 'Your reference' }];
  return [
    ...first,
    { label: 'Pay deposit', detail: 'On PayMongo' },
    { label: 'Confirmed', detail: 'Your reference' },
  ];
}

/** The step the booking form is on, counted from 0. */
export const GUEST_FORM_STEP = 1;

/** The line under the form's heading; a transfer's says where you are picked up (ADR-0020). */
export function guestBookingSubtitle(
  kind: GuestBookingKind,
  businessName: string,
  transfer = false,
): string {
  if (transfer) {
    if (kind === 'request') {
      return `Tell us who is coming and where to pick you up, then send your request: nothing is paid until ${businessName} says yes.`;
    }
    if (kind === 'pay-on-day') {
      return `Tell us who is coming and where to pick you up, then book. You pay ${businessName} on the day.`;
    }
    return 'Tell us who is coming and where to pick you up, then pay the deposit to confirm.';
  }
  if (kind === 'request') {
    return `Tell us who is coming, then send your request: nothing is paid until ${businessName} says yes.`;
  }
  if (kind === 'pay-on-day') {
    return `Tell us who is coming, then book. You pay ${businessName} on the day.`;
  }
  return 'Tell us who is coming, then pay the deposit to confirm your seats.';
}

export type PartyField = 'adults' | 'children' | 'infants';

export interface PartyRow {
  name: PartyField;
  label: string;
  /** The price each, or what it means for the group. */
  hint: string;
  /** The fewest the counter goes to. */
  min: number;
  /** The words of the counter's buttons: "One more adult". */
  one: string;
}

/**
 * The counters of "Who is coming": the ages the tour takes, each with its price. A private trip
 * has one price for the group (ADR-0014), so its rows say so instead.
 */
export function partyRows(
  service: Pick<PublicService, 'joinerEnabled' | 'adultPrice' | 'childPrice' | 'infantPrice'>,
  currency: string,
  isPrivate: boolean,
): PartyRow[] {
  const each = (price: number | null, free: string) => {
    if (isPrivate || !service.joinerEnabled) return 'In the group price';
    if (price === null || price === 0) return free;
    return `${formatMoney(price, currency)} each`;
  };
  // A private-only tour takes guests of every age (ADR-0014 decision 2).
  const takesChildren = !service.joinerEnabled || service.childPrice !== null;
  const takesInfants = !service.joinerEnabled || service.infantPrice !== null;
  const rows: PartyRow[] = [
    {
      name: 'adults',
      label: 'Adults',
      hint: each(service.adultPrice, 'Free'),
      min: 1,
      one: 'adult',
    },
  ];
  if (takesChildren) {
    rows.push({
      name: 'children',
      label: 'Children',
      hint: each(service.childPrice, 'Free'),
      min: 0,
      one: 'child',
    });
  }
  if (takesInfants) {
    rows.push({
      name: 'infants',
      label: 'Infants',
      hint: each(service.infantPrice, 'Free, but they take a seat'),
      min: 0,
      one: 'infant',
    });
  }
  return rows;
}

/**
 * The most guests the counters allow: the seats a shared party can book online, or every seat of
 * the departure for a private trip. The API checks again when the booking is made.
 */
export function partyLimit(
  departure: Pick<PublicDeparture, 'seatsLeft' | 'onlineSeatsLeft'>,
  isPrivate: boolean,
): number {
  return isPrivate ? departure.seatsLeft : Math.min(departure.onlineSeatsLeft, departure.seatsLeft);
}

/** The line under the counters. */
export function seatsLine(
  departure: Pick<PublicDeparture, 'seatsLeft' | 'onlineSeatsLeft'>,
  isPrivate: boolean,
  transfer = false,
): string {
  if (isPrivate) {
    return transfer
      ? 'Only your group rides: one price for the whole vehicle.'
      : 'The whole departure is yours: one price for the group.';
  }
  const online = partyLimit(departure, false);
  const seats = `${online} ${online === 1 ? 'seat' : 'seats'}`;
  return online < departure.seatsLeft
    ? `${seats} can be booked online on this departure.`
    : `${seats} left on this departure.`;
}

/** Fees paid on the day, as "Before you book" says them. */
export function payOnDayFees(service: Pick<PublicService, 'fees'>, currency: string): string[] {
  return service.fees
    .filter((fee) => fee.collection === 'PAY_ON_DAY')
    .map(
      (fee) =>
        `${fee.name}: ${formatMoney(fee.amount, currency)} per adult and child, paid on the day.`,
    );
}

export type GuestBookingTone = 'success' | 'warning' | 'info' | 'danger' | 'neutral';

/** What the top of the guest's booking page says, as the "Your booking" designs show it. */
export interface GuestBookingStatus {
  /** A name for the state, for tests and the page's `data-state`. */
  state: string;
  tone: GuestBookingTone;
  badge: string;
  heading: string;
  line: string;
  /** Where the booking steps stand; null once the booking has ended. */
  steps: { kind: GuestBookingKind; current: number; finished: boolean } | null;
}

/**
 * The booking page's status, from what the API says (display only: the API decides every
 * state). Confirmed has every step ticked, a deposit to pay is on "Pay deposit", and a request
 * waiting for an answer is on "Request sent".
 */
export function guestBookingStatus(
  booking: GuestBooking,
  deposit: DepositState,
  request: RequestState,
  timezone: string,
): GuestBookingStatus {
  const biz = booking.businessName;
  const { rental, stay } = booking;
  const held = heldWords(rental, stay);
  const again = rental || stay ? 'if any are free' : 'if seats are left';
  const money = (amount: number) => formatMoney(amount, booking.currency);
  const first = booking.guest.name.trim().split(/\s+/)[0] ?? '';
  const ended = (
    state: string,
    tone: GuestBookingTone,
    badge: string,
    heading: string,
    line: string,
  ) => ({
    state,
    tone,
    badge,
    heading,
    line,
    steps: null,
  });

  if (request.kind === 'waiting') {
    const by = request.replyBy ? ` by ${formatInstant(request.replyBy, timezone)}` : ' soon';
    const later = booking.deposit
      ? ` If they say yes, you pay a deposit of ${money(booking.deposit.amount)} online to confirm.`
      : '';
    return {
      state: 'request-waiting',
      tone: 'info',
      badge: 'Request sent',
      heading: 'Request sent',
      line: `${biz} will answer${by}. Your ${held.name} ${held.are} held until then, and you pay nothing now. We email you their answer.${later}`,
      steps: { kind: 'request', current: 2, finished: true },
    };
  }
  if (request.kind === 'declined') {
    return ended(
      'request-declined',
      'danger',
      'Declined',
      'Request declined',
      `${biz} could not accept this request. Nothing was charged, and the ${held.name} ${held.were} released. Contact them for another date or ${stay ? 'room' : rental ? 'item' : 'trip'}.`,
    );
  }
  if (request.kind === 'unanswered') {
    return ended(
      'request-unanswered',
      'neutral',
      'Expired',
      'Request expired',
      `${biz} did not answer this request in time, so it expired and the ${held.name} ${held.were} released. Nothing was charged.`,
    );
  }
  if (deposit.kind === 'to-pay') {
    const by = deposit.holdExpiresAt
      ? `by ${formatInstant(deposit.holdExpiresAt, timezone)}`
      : 'soon';
    return {
      state: 'deposit-to-pay',
      tone: 'warning',
      badge: 'Waiting for your deposit',
      heading:
        request.kind === 'approved'
          ? 'Request approved: pay your deposit'
          : 'Pay your deposit to confirm',
      line: `${request.kind === 'approved' ? `${biz} said yes. ` : ''}Pay the deposit of ${money(deposit.amount)} ${by} to keep your ${held.name}. If it is not paid by then, the ${held.name} ${held.are} released.`,
      steps: { kind: 'deposit', current: 2, finished: false },
    };
  }
  if (deposit.kind === 'confirming') {
    return {
      state: 'deposit-confirming',
      tone: 'warning',
      badge: 'Confirming your deposit',
      heading: 'Confirming your deposit',
      line: `Waiting for PayMongo to confirm your deposit of ${money(deposit.amount)}. This page updates by itself; it usually takes less than a minute. If you did not pay, the ${held.name} ${held.are} released when the hold ends.`,
      steps: { kind: 'deposit', current: 2, finished: false },
    };
  }
  if (deposit.kind === 'expired') {
    return ended(
      'deposit-expired',
      'neutral',
      'Expired',
      'Booking expired',
      `The deposit was not paid in time, so the ${held.name} ${held.were} released. You can book again ${again}.`,
    );
  }
  if (deposit.kind === 'refund-due') {
    const cancelled = booking.status === 'CANCELLED';
    return ended(
      'deposit-refund',
      cancelled ? 'danger' : 'neutral',
      cancelled ? 'Cancelled' : 'Expired',
      cancelled ? 'Booking cancelled' : 'Booking expired',
      cancelled && stay
        ? stayDepositLine(stay, money(deposit.amount), biz)
        : `Your deposit of ${money(deposit.amount)} was received, but this booking is no longer active. Contact ${biz} about getting it back.`,
    );
  }
  switch (booking.status) {
    case 'CONFIRMED': {
      const kind = booking.deposit ? 'deposit' : 'pay-on-day';
      if (stay) {
        const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long' });
        const day = weekday.format(new Date(`${stay.checkIn}T00:00:00Z`));
        const left = booking.toPayAmount > 0 ? ` Pay the ${money(booking.toPayAmount)} left.` : '';
        return {
          state: 'confirmed',
          tone: 'success',
          badge: 'Confirmed',
          heading: `See you on ${day}${first ? `, ${first}` : ''}`,
          line: `Your stay is booked. Check in on ${formatLocalDate(stay.checkIn)} from ${minuteToTimeInput(stay.checkInMinute)} at ${stay.place}.${left}`,
          steps: { kind, current: kind === 'deposit' ? 3 : 2, finished: true },
        };
      }
      // Rentals are left out: staff made most of them, and those are not emailed.
      const sent =
        booking.guest.email && !rental ? ` We sent the details to ${booking.guest.email}.` : '';
      const where = rental
        ? 'at pick-up'
        : booking.routeFrom !== null
          ? 'when you are picked up'
          : 'at the meeting point';
      return {
        state: 'confirmed',
        tone: 'success',
        badge: 'Confirmed',
        heading: first ? `You’re booked, ${first}` : 'You’re booked',
        line: `Your ${held.name} ${held.are} booked. Show this page or your reference ${where}.${sent}`,
        steps: { kind, current: kind === 'deposit' ? 3 : 2, finished: true },
      };
    }
    case 'CANCELLED':
      return ended(
        'cancelled',
        'danger',
        'Cancelled',
        'Booking cancelled',
        `This booking was cancelled. Contact ${biz} with any questions.`,
      );
    case 'EXPIRED':
      return ended(
        'expired',
        'neutral',
        'Expired',
        'Booking expired',
        `This booking expired, so the ${held.name} ${held.were} released. You can book again ${again}.`,
      );
    case 'COMPLETED':
      return ended(
        'completed',
        'success',
        'Completed',
        stay ? 'Stay completed' : rental ? 'Rental completed' : 'Trip completed',
        `This ${stay ? 'stay has ended' : rental ? 'rental has ended' : 'trip has taken place'}. Thank you for booking with ${biz}.`,
      );
    case 'NO_SHOW':
      return ended(
        'no-show',
        'neutral',
        'No-show',
        'Marked as a no-show',
        `${biz} marked this booking as a no-show. Contact them with any questions.`,
      );
    case 'PENDING':
      return {
        state: 'pending',
        tone: 'warning',
        badge: 'Not confirmed yet',
        heading: 'Your booking is not confirmed yet',
        line: `${biz} has not confirmed this booking yet.`,
        steps: null,
      };
  }
}

/**
 * What becomes of a cancelled stay's deposit (ADR-0022 decision 10). Who cancelled is not saved, so
 * both cases are said.
 */
function stayDepositLine(
  stay: NonNullable<GuestBooking['stay']>,
  deposit: string,
  biz: string,
): string {
  const terms =
    stay.refundDays === null
      ? ''
      : ` It is returned in full if ${biz} cancelled, or if you cancelled by ${formatLocalDate(refundUntil(stay.checkIn, stay.refundDays))}; after that it is not returned.`;
  return `This stay was cancelled. You had paid a deposit of ${deposit}.${terms} Contact ${biz} with any questions.`;
}

/**
 * A price line as guests read it: a transfer's private line says "Whole vehicle" (ADR-0020). The
 * saved line keeps the API's words; only what the page shows changes.
 */
export function priceLineLabel(label: string, transfer: boolean): string {
  return transfer ? label.replace(/^Private trip/, 'Whole vehicle') : label;
}
