import {
  minuteToTimeInput,
  type Booking,
  type BookingPaymentStatus,
  type BookingSource,
  type BookingStatus,
} from '@agova/validation';
import type { Response } from 'express';
import { toLocal } from '../departures/local-time';

// Bookings and guest lists as CSV (owner decision, 2026-12-20): what owners and admins take into
// a spreadsheet. RFC 4180 with CRLF line ends and a byte-order mark, so Excel reads names such as
// "Peñafrancia" as UTF-8. Amounts are plain decimals (1080.00) with the currency in its own
// column, so a spreadsheet can add them up.

const STATUS: Record<BookingStatus, string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
  NO_SHOW: 'No-show',
  EXPIRED: 'Expired',
};

const SOURCE: Record<BookingSource, string> = {
  WALK_IN: 'Walk-in',
  MESSENGER: 'Messenger',
  PHONE: 'Phone',
  HOTEL: 'Hotel',
  AGENT: 'Agent',
  OTHER: 'Other',
  ONLINE: 'Online',
};

const PAYMENT: Record<BookingPaymentStatus, string> = {
  UNPAID: 'Unpaid',
  PARTIAL: 'Partly paid',
  PAID: 'Paid',
  OVERPAID: 'Overpaid',
};

/** The bookings a guest list holds: everyone expected, or who came; not cancelled or expired. */
export const GUEST_LIST_STATUSES: BookingStatus[] = [
  'CONFIRMED',
  'PENDING',
  'COMPLETED',
  'NO_SHOW',
];

/** A value Kumpas wrote, in a known shape, that may start with `+` or `-`. */
export type Exact = { amount: string } | { phone: string };
export type Cell = string | number | null | Exact;

// What may stay as it is: an amount this module wrote, and a phone number as booking forms
// accept it (digits, spaces, +, ( ) and -, starting with a digit, + or an opening bracket).
const AMOUNT = /^-?\d+\.\d{2}$/;
const PHONE = /^[+(]?\d[\d\s()-]*$/;
// Characters a spreadsheet may read as the start of a formula, full-width forms included, after
// any spaces or invisible characters in front.
const FORMULA_START = /^[\s\u200B-\u200D\u2060\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r]/;

/**
 * One field. Text can start with `=`, `+`, `-` or `@`, which a spreadsheet would run as a
 * formula (CSV injection): such text gets a leading apostrophe. Amounts in their exact shape are
 * left as they are. A phone number in its exact shape is written as `="<number>"`, which Excel and
 * Google Sheets show as the text typed: as a bare value Excel turns `+639171234567` into
 * 6.39E+11 and drops the 0 of `09171234567`. Its shape allows no quote or letter, so nothing else
 * can ride in that formula. Fields with a comma, a quote or a line break are quoted.
 */
export function csvField(value: Cell): string {
  if (value === null) return '';
  let text: string;
  if (typeof value === 'number') text = String(value);
  else if (typeof value === 'object') {
    const exact = 'amount' in value ? AMOUNT.test(value.amount) : PHONE.test(value.phone);
    text = 'amount' in value ? value.amount : value.phone;
    if (exact && 'phone' in value) text = `="${text}"`;
    else if (!exact && FORMULA_START.test(text)) text = `'${text}`;
  } else {
    text = value;
    if (FORMULA_START.test(text)) text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvFile(header: string[], rows: Cell[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvField).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** 108000 minor units is "1080.00". */
export function amount(minor: number): Exact {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  return { amount: `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}` };
}

function localStamp(iso: string, timezone: string): string {
  const { date, time } = toLocal(new Date(iso), timezone);
  return `${date} ${time}`;
}

const yesNo = (value: boolean) => (value ? 'Yes' : 'No');

/** Every booking given, one row each, with its money (bookings list export). */
export function bookingsCsv(bookings: Booking[], timezone: string): string {
  return csvFile(
    [
      'Reference',
      'Status',
      'Trip',
      'Date',
      'Time',
      'Guest',
      'Phone',
      'Email',
      'Adults',
      'Children',
      'Infants',
      'Seats',
      'Private',
      'Pick-up',
      'Drop-off',
      'Source',
      'Source note',
      'Notes',
      'Currency',
      'Total',
      'Deposit',
      'Paid',
      'Refunded',
      'Balance',
      'Payment',
      'Booked at',
      'Until',
      'Items or rooms',
    ],
    bookings.map((b) => [
      b.reference,
      STATUS[b.status],
      ...tripCells(b),
      b.guest.name,
      { phone: b.guest.phone },
      b.guest.email,
      b.adults,
      b.children,
      b.infants,
      b.seatsHeld,
      yesNo(b.isPrivate),
      b.pickupPlace,
      b.dropoffPlace,
      SOURCE[b.source],
      b.sourceNote,
      b.notes,
      b.currency,
      amount(b.price.totalAmount),
      b.depositAmount === null ? null : amount(b.depositAmount),
      amount(b.payment.paidAmount),
      amount(b.payment.refundedAmount),
      amount(b.payment.balanceAmount),
      PAYMENT[b.payment.status],
      localStamp(b.createdAt, timezone),
      ...untilCells(b),
    ]),
  );
}

/** A rental's return or a stay's check-out, and how many items or rooms; empty for a trip. */
function untilCells(b: Booking): [string, number | null] {
  if (b.stay) {
    return [`${b.stay.checkOut} ${minuteToTimeInput(b.stay.checkOutMinute)}`, b.stay.rooms];
  }
  if (b.rental) return [`${b.rental.returnDate} ${b.rental.returnTime}`, b.rental.count];
  return ['', null];
}

/** The trip's name, date and time: a departure's, a rental's pick-up, or a stay's check-in. */
function tripCells(b: Booking): [string, string, string] {
  if (b.stay) return [b.stay.serviceName, b.stay.checkIn, minuteToTimeInput(b.stay.checkInMinute)];
  const on = b.departure ?? b.rental;
  return on ? [on.serviceName, on.localDate, on.localTime] : ['', '', ''];
}

/** One departure's guests, for checking them in: party, contact and what is left to collect. */
export function guestListCsv(bookings: Booking[]): string {
  return csvFile(
    [
      'Reference',
      'Status',
      'Trip',
      'Date',
      'Time',
      'Guest',
      'Phone',
      'Email',
      'Adults',
      'Children',
      'Infants',
      'Seats',
      'Private',
      'Pick-up',
      'Drop-off',
      'Notes',
      'Currency',
      'To collect',
    ],
    bookings.map((b) => [
      b.reference,
      STATUS[b.status],
      ...tripCells(b),
      b.guest.name,
      { phone: b.guest.phone },
      b.guest.email,
      b.adults,
      b.children,
      b.infants,
      b.seatsHeld,
      yesNo(b.isPrivate),
      b.pickupPlace,
      b.dropoffPlace,
      b.notes,
      b.currency,
      amount(Math.max(0, b.payment.balanceAmount)),
    ]),
  );
}

/** Sends a CSV as a download. Guests' details: never cached, by the browser or on the way. */
export function sendCsv(res: Response, filename: string, body: string): void {
  res.set({
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="${filename}"`,
    'cache-control': 'no-store',
  });
  res.send(body);
}
