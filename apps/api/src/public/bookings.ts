import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@agova/db';
import { minuteToTimeInput, type BookingDetail, type GuestBooking } from '@agova/validation';
import { loadDetail } from '../bookings/bookings';
import { looksLikeLink } from '../bookings/emails';
import { startOfLocalDay } from '../departures/local-time';
import type { PublicOrganizationContext } from './catalog';

export const GUEST_NAME_HIDDEN = '(name hidden)';
export const PLACE_HIDDEN = '(place hidden)';

/** A place the guest typed, hidden on the page when it reads like a web address, as names are. */
const shownPlace = (place: string | null) =>
  place !== null && looksLikeLink(place) ? PLACE_HIDDEN : place;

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

/**
 * The page to pay the deposit on, while the booking is PENDING, its hold lasts and its gateway
 * attempt is still open; null otherwise.
 */
export async function pendingPayUrl(
  db: PrismaClient,
  organizationId: string,
  booking: Pick<BookingDetail, 'id' | 'status' | 'holdExpiresAt'>,
  now = new Date(),
): Promise<string | null> {
  if (booking.status !== 'PENDING' || booking.holdExpiresAt === null) return null;
  if (new Date(booking.holdExpiresAt) <= now) return null;
  const attempt = await db.payment.findFirst({
    where: {
      organizationId,
      bookingId: booking.id,
      status: 'PENDING',
      provider: { not: 'MANUAL' },
      expiresAt: { gt: now },
    },
    select: { checkoutUrl: true },
    orderBy: { createdAt: 'desc' },
  });
  return attempt?.checkoutUrl ?? null;
}

/** The guest's view, with the deposit's pay link looked up. */
export async function guestView(
  db: PrismaClient,
  booking: BookingDetail,
  organization: PublicOrganizationContext,
): Promise<GuestBooking> {
  const [payUrl, travelMinutes] = await Promise.all([
    pendingPayUrl(db, organization.id, booking),
    travelMinutesOf(db, organization.id, booking),
  ]);
  return toGuestBooking(booking, organization, payUrl, travelMinutes);
}

/** About how long the booked transfer takes (ADR-0020); null for anything else. */
async function travelMinutesOf(
  db: PrismaClient,
  organizationId: string,
  { departure }: BookingDetail,
): Promise<number | null> {
  if (departure?.serviceKind !== 'TRANSFER') return null;
  const service = await db.service.findFirst({
    where: { id: departure.serviceId, organizationId },
    select: { durationMinutes: true },
  });
  return service?.durationMinutes ?? null;
}

/** The booking as its guest sees it: no payments, history, notes, source or staff. */
export function toGuestBooking(
  booking: BookingDetail,
  organization: PublicOrganizationContext,
  payUrl: string | null,
  travelMinutes: number | null,
): GuestBooking {
  const { price } = booking;
  // Waiting for the business: no deposit is asked for yet, and the hold is the reply deadline.
  const waiting = booking.status === 'PENDING' && booking.request?.approvedAt === null;
  const { stay } = booking;
  const on =
    booking.departure ??
    booking.rental ??
    (stay && {
      serviceName: stay.serviceName,
      // A stay's nights start at midnight; guests are told when they can come in.
      localDate: stay.checkIn,
      localTime: minuteToTimeInput(stay.checkInMinute),
      startsAt: new Date(
        startOfLocalDay(stay.checkIn, organization.timezone).getTime() +
          stay.checkInMinute * 60_000,
      ).toISOString(),
    });
  if (!on) throw new Error('A booking of nothing (booking_item_check)');
  return {
    reference: booking.reference,
    status: booking.status,
    businessName: organization.name,
    // A rental booking starts at its pick-up (ADR-0021).
    serviceName: on.serviceName,
    startsAt: on.startsAt,
    localDate: on.localDate,
    localTime: on.localTime,
    periodName: booking.departure?.periodName ?? null,
    routeFrom: booking.departure?.routeFrom ?? null,
    routeTo: booking.departure?.routeTo ?? null,
    pickupPlace: shownPlace(booking.pickupPlace),
    dropoffPlace: shownPlace(booking.dropoffPlace),
    travelMinutes,
    rental: booking.rental && {
      count: booking.rental.count,
      unit: booking.rental.unit,
      length: booking.rental.length,
      returnDate: booking.rental.returnDate,
      returnTime: booking.rental.returnTime,
      place: booking.rental.place,
      heldAtPickup: booking.rental.heldAtPickup,
    },
    stay: stay && {
      rooms: stay.rooms,
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      nights: stay.nights,
      checkInMinute: stay.checkInMinute,
      checkOutMinute: stay.checkOutMinute,
      place: stay.place,
      refundDays: booking.depositAmount === null ? null : stay.refundDays,
    },
    adults: booking.adults,
    children: booking.children,
    infants: booking.infants,
    isPrivate: booking.isPrivate,
    guest: {
      // Whoever holds the link sees this page: a name that reads like a web address is not shown
      // on it (owner decision, 2026-12-08, security review), as in the business's emails.
      name: looksLikeLink(booking.guest.name) ? GUEST_NAME_HIDDEN : booking.guest.name,
      phone: maskPhone(booking.guest.phone),
      email: booking.guest.email === null ? null : maskEmail(booking.guest.email),
    },
    currency: booking.currency,
    price: {
      // A staff price override (and its reason) stays private: the lines would not add up to it.
      // The season's name is for the team (ADR-0022 decision 6).
      lines:
        price.overrideReason === null
          ? price.lines.map(({ season: _season, ...line }) => line)
          : [],
      payOnDayAmount: price.payOnDayAmount,
      totalAmount: price.totalAmount,
    },
    request:
      booking.request === null
        ? null
        : {
            approved: booking.request.approvedAt !== null,
            replyBy: waiting ? booking.holdExpiresAt : null,
          },
    toPayAmount: Math.max(0, booking.payment.balanceAmount),
    deposit:
      booking.depositAmount === null
        ? null
        : {
            amount: booking.depositAmount,
            // Only payments the gateway confirmed count (part 5); a browser return never does.
            paid:
              booking.payment.paidAmount - booking.payment.refundedAmount >= booking.depositAmount,
            payUrl,
            holdExpiresAt: booking.status === 'PENDING' && !waiting ? booking.holdExpiresAt : null,
          },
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
  return guestView(db, await loadDetail(db, organization, row.id), organization);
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
