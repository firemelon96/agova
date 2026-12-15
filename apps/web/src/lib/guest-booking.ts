import type { PublicDeparture, PublicService } from '@agova/validation';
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
export function guestBookingSteps(kind: GuestBookingKind, when: string): GuestBookingStep[] {
  const first = [
    { label: 'Trip and date', detail: when },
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

/** The line under the form's heading. */
export function guestBookingSubtitle(kind: GuestBookingKind, businessName: string): string {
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
): string {
  if (isPrivate) return 'The whole departure is yours: one price for the group.';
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
