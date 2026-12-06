import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@agova/db';
import type { BookingDetail, GuestBooking } from '@agova/validation';
import { loadDetail } from '../bookings/bookings';
import type { PublicOrganizationContext } from './catalog';

// Guests' bookings on the public page (ADR-0004 slice 2): the signed booking link, what it shows,
// and finding a booking again by its reference and the guest's phone or email.

/**
 * The key that signs booking links, derived from the auth secret under its own label: nothing
 * extra to configure, and a link key is never a session key. Rotating BETTER_AUTH_SECRET ends
 * every session and every booking link.
 */
export function bookingLinkKey(authSecret: string): Buffer {
  return createHmac('sha256', authSecret).update('agova:booking-link:v1').digest();
}

/** The token of one booking's link. Deterministic, so a retried booking gets the same link. */
export function bookingToken(key: Buffer, organizationId: string, bookingId: string): string {
  return createHmac('sha256', key).update(`${organizationId}:${bookingId}`).digest('base64url');
}

function tokenMatches(expected: string, given: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

function digits(value: string): string {
  return value.replace(/\D/g, '');
}

/** "•••• 4567": enough for the guest to recognise their number. */
export function maskPhone(phone: string): string {
  return `•••• ${digits(phone).slice(-4)}`;
}

/** "a•••@example.com". */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return `${email.slice(0, 1)}•••${email.slice(at)}`;
}

/** The booking as its guest sees it: no payments, history, notes, source or staff. */
export function toGuestBooking(
  booking: BookingDetail,
  organization: PublicOrganizationContext,
): GuestBooking {
  const { price } = booking;
  return {
    reference: booking.reference,
    status: booking.status,
    businessName: organization.name,
    serviceName: booking.departure.serviceName,
    startsAt: booking.departure.startsAt,
    localDate: booking.departure.localDate,
    localTime: booking.departure.localTime,
    adults: booking.adults,
    children: booking.children,
    infants: booking.infants,
    isPrivate: booking.isPrivate,
    guest: {
      name: booking.guest.name,
      phone: maskPhone(booking.guest.phone),
      email: booking.guest.email === null ? null : maskEmail(booking.guest.email),
    },
    currency: booking.currency,
    price: {
      // A staff price override (and its reason) stays private: the lines would not add up to it.
      lines: price.overrideReason === null ? price.lines : [],
      payOnDayAmount: price.payOnDayAmount,
      totalAmount: price.totalAmount,
    },
    toPayAmount: Math.max(0, booking.payment.balanceAmount),
  };
}

/** The booking with this reference and link token, or null for either being wrong. */
export async function findGuestBooking(
  db: PrismaClient,
  key: Buffer,
  organization: PublicOrganizationContext,
  reference: string,
  token: string,
): Promise<GuestBooking | null> {
  const row = await db.booking.findFirst({
    where: { reference, organizationId: organization.id },
    select: { id: true },
  });
  // The same comparison runs for an unknown reference, so timing does not tell them apart.
  const expected = bookingToken(
    key,
    organization.id,
    row?.id ?? '00000000-0000-0000-0000-000000000000',
  );
  if (!tokenMatches(expected, token) || !row) return null;
  return toGuestBooking(await loadDetail(db, organization, row.id), organization);
}

/**
 * Whether `contact` is the booking's email (any case) or phone number. Phones compare by digits,
 * and by their last 10 digits when both have at least 10, so "+63 917 123 4567" matches
 * "0917-123-4567".
 */
export function contactMatches(contact: string, phone: string, email: string | null): boolean {
  const given = contact.trim();
  if (given.includes('@')) return email !== null && email.toLowerCase() === given.toLowerCase();
  const a = digits(given);
  const b = digits(phone);
  if (a.length < 7) return false;
  return a === b || (a.length >= 10 && b.length >= 10 && a.slice(-10) === b.slice(-10));
}

/**
 * The link token of the booking with this reference, when `contact` is its phone or email; null
 * otherwise. An unknown reference and a wrong contact are not told apart.
 */
export async function lookUpBooking(
  db: PrismaClient,
  key: Buffer,
  organization: PublicOrganizationContext,
  reference: string,
  contact: string,
): Promise<{ reference: string; token: string } | null> {
  const row = await db.booking.findFirst({
    where: { reference, organizationId: organization.id },
    select: { id: true, reference: true, guestPhone: true, guestEmail: true },
  });
  if (!row || !contactMatches(contact, row.guestPhone, row.guestEmail)) return null;
  return { reference: row.reference, token: bookingToken(key, organization.id, row.id) };
}
