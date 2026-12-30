import { heldWords, refundTermsText, rentalLengthText } from '@agova/booking';
import {
  composeEmail,
  singleLine,
  type EmailBlock,
  type EmailBrand,
  type EmailMessage,
} from '@agova/notifications';
import { GUEST_NAME_MAX_LENGTH, minuteToTimeInput, type BookingDetail } from '@agova/validation';

/** Longest guest-written value, in characters, that goes into a business email. */
const GUEST_TEXT_MAX_LENGTH = GUEST_NAME_MAX_LENGTH;

/** Guest-written text on one line and no longer than a name may be. */
function guestText(value: string): string {
  const flat = singleLine(value);
  return flat.length > GUEST_TEXT_MAX_LENGTH
    ? `${flat.slice(0, GUEST_TEXT_MAX_LENGTH - 1).trimEnd()}…`
    : flat;
}

// A web address or domain: "https://", "www.", an IP address, a name with a common web ending
// such as "name.com" or "name.ph", or any "name.word/" with a path. Mail apps turn these into
// links, so a guest could otherwise put a link in staff inboxes through the name field, or on
// "Your booking" through a pick-up place (security reviews). Only known endings count, so an
// address such as "St.Monica" or "Brgy.San Jose" is not taken for one (owner decision,
// 2026-12-22).
const WEB_ENDINGS =
  'com|net|org|info|biz|ph|io|co|me|app|dev|page|site|online|shop|store|xyz|link|click|live|top|club|ly|gl|to|cc|us|uk|de|ru|cn|jp|asia|gov|edu|tk|ml|ga|cf|gq|example|test';
const LINK_LIKE = new RegExp(
  `://|www\\.|\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b|[\\p{L}\\p{N}-]\\.(?:${WEB_ENDINGS})(?![\\p{L}\\p{N}])|[\\p{L}\\p{N}-]\\.\\p{L}{2,}/`,
  'iu',
);

/** Wide and ideographic dots read as dots ("name．com"), as browsers would take them. */
function withPlainDots(value: string): string {
  return value.normalize('NFKC').replace(/[\u3002\uFF0E\uFF61]/g, '.');
}

/** Whether booker-written text looks like a web address or domain. */
export function looksLikeLink(value: string): boolean {
  return LINK_LIKE.test(withPlainDots(value));
}

/** The guest's name, or a pointer to the booking when it looks like a link. */
function guestName(value: string): string {
  const name = guestText(value);
  return looksLikeLink(name) ? '(open the booking to see the name)' : name;
}

/** Whole minor units as, for example, "PHP 1,400.00" (two-decimal currencies, ADR-0004). */
export function emailMoney(minor: number, currency: string): string {
  const major = (minor / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${major}`;
}

/** "8 Dec 2026, 08:00" from a local date and time; already in the organization's timezone. */
export function localWhen(localDate: string, localTime: string): string {
  return `${localDay(localDate)}, ${localTime}`;
}

/** "8 Dec 2026". */
function localDay(localDate: string): string {
  const [year, month, day] = localDate.split('-').map(Number);
  const monthName = new Date(Date.UTC(year!, month! - 1, day)).toLocaleString('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });
  return `${day} ${monthName} ${year}`;
}

/**
 * The trip as booking emails name it: the service's name, marked when the group has the departure
 * to itself (ADR-0014), or the whole vehicle on a transfer (ADR-0020). A rental is its item and how many: "Scooter × 2" (ADR-0021).
 */
export function tripName(
  booking: Pick<BookingDetail, 'departure' | 'rental' | 'stay' | 'isPrivate'>,
): string {
  if (booking.stay) return `${singleLine(booking.stay.serviceName)} × ${booking.stay.rooms}`;
  if (booking.rental) return `${singleLine(booking.rental.serviceName)} × ${booking.rental.count}`;
  const name = singleLine(booking.departure?.serviceName ?? '');
  if (!booking.isPrivate) return name;
  const transfer = booking.departure?.routeFrom != null && booking.departure.routeTo != null;
  return `${name} (${transfer ? 'whole vehicle' : 'private trip'})`;
}

/**
 * "8 Dec 2026, Morning · 08:00", or "8 Dec 2026, 08:00" for a departure without a period. A
 * rental's is its pick-up, and a stay's its check-in.
 */
export function tripWhen(booking: Pick<BookingDetail, 'departure' | 'rental' | 'stay'>): string {
  if (booking.stay) {
    return localWhen(booking.stay.checkIn, minuteToTimeInput(booking.stay.checkInMinute));
  }
  if (!booking.departure) {
    return booking.rental ? localWhen(booking.rental.localDate, booking.rental.localTime) : '';
  }
  const { localDate, localTime, periodName } = booking.departure;
  const period = periodName === null ? '' : singleLine(periodName);
  return localWhen(localDate, period === '' ? localTime : `${period} · ${localTime}`);
}

/** A transfer's route, "Puerto Princesa to El Nido", as a details row; none for a tour. */
function routeRows(booking: Pick<BookingDetail, 'departure'>): (readonly [string, string])[] {
  if (!booking.departure) return [];
  const { routeFrom, routeTo } = booking.departure;
  if (routeFrom === null || routeTo === null) return [];
  return [['Route', `${singleLine(routeFrom)} to ${singleLine(routeTo)}`]];
}

/**
 * For a transfer: where the pick-up place is. The guest typed it, so like their name it is never
 * in an email to the guest (owner decision, 2026-12-22, amending ADR-0020 decision 4).
 */
function pickupBlocks(booking: Pick<BookingDetail, 'pickupPlace'>, where: string): EmailBlock[] {
  return booking.pickupPlace === null
    ? []
    : [{ kind: 'paragraph', text: `The pick-up place you gave is on ${where}.` }];
}

function party({ adults, children, infants }: BookingDetail): string {
  const parts = [`${adults} adult${adults === 1 ? '' : 's'}`];
  if (children > 0) parts.push(`${children} child${children === 1 ? '' : 'ren'}`);
  if (infants > 0) parts.push(`${infants} infant${infants === 1 ? '' : 's'}`);
  return parts.join(', ');
}

/** Business-written text for a guest's inbox: one that looks like a link stays on the page. */
function settingText(value: string): string {
  const text = singleLine(value);
  return looksLikeLink(text) ? '(see your booking page)' : text;
}

/**
 * What was booked, as details rows: the trip, its route, when and the party; or a rental's items,
 * pick-up, return, place and guests (ADR-0021); or a stay's rooms, nights, address and guests
 * (ADR-0022). `timezone` is named in emails to guests, who are
 * also told what the business holds at pick-up (decision 2).
 */
function bookedRows(
  booking: BookingDetail,
  timezone: string | null = null,
): (readonly [string, string])[] {
  const zone = timezone === null ? '' : ` (${timezone} time)`;
  const { rental, stay } = booking;
  const place = (text: string) => (timezone === null ? singleLine(text) : settingText(text));
  if (stay) {
    const { nights } = stay;
    return [
      ['Accommodation', tripName(booking)],
      [
        'Check-in',
        `${localDay(stay.checkIn)}, from ${minuteToTimeInput(stay.checkInMinute)}${zone}`,
      ],
      [
        'Check-out',
        `${localDay(stay.checkOut)}, by ${minuteToTimeInput(stay.checkOutMinute)}${zone}`,
      ],
      ['For', `${nights} ${nights === 1 ? 'night' : 'nights'}`],
      ['Address', place(stay.place)],
      ['Guests', party(booking)],
    ];
  }
  if (!rental) {
    return [
      ['Trip', tripName(booking)],
      ...routeRows(booking),
      ['When', `${tripWhen(booking)}${zone}`],
      ['Party', party(booking)],
    ];
  }
  return [
    ['Rental', tripName(booking)],
    ['Pick-up', `${tripWhen(booking)}${zone}`],
    ['Return', `${localWhen(rental.returnDate, rental.returnTime)}${zone}`],
    ['For', rentalLengthText(rental.unit, rental.length)],
    ['Where', place(rental.place)],
    ['Guests', String(booking.adults)],
    ...(timezone !== null && rental.heldAtPickup
      ? [['Held at pick-up', settingText(rental.heldAtPickup)] as const]
      : []),
  ];
}

/**
 * Sent to the organization's owner and admins when a guest books on the public page (owner
 * decision, 2026-12-07). It carries the guest's name and phone so staff can reach them; the
 * guest's notes stay on the booking page, and a name that looks like a link is not shown, so a
 * guest cannot write links into staff inboxes. Never the guest's booking-link token.
 */
export function newOnlineBookingEmail(
  to: string,
  {
    organizationName,
    booking,
    url,
    replyBy = null,
  }: {
    organizationName: string;
    booking: BookingDetail;
    url: string;
    /**
     * For a new request (ADR-0004 decision 3): when it expires unanswered, in the organization's
     * local time. Null for a confirmed booking.
     */
    replyBy?: string | null;
  },
): EmailMessage {
  organizationName = singleLine(organizationName);
  const trip = tripName(booking);
  const when = tripWhen(booking);
  const email = booking.guest.email ? guestText(booking.guest.email) : null;
  const isNewRequest = replyBy !== null;
  const held = heldWords(booking.rental, booking.stay);
  // A request confirmed later (approved, then paid) is announced again as confirmed.
  const intro = isNewRequest
    ? `A guest asked to book with ${organizationName}. Approve or decline the request by ${replyBy}; otherwise it expires and its ${held.name} ${held.go} back.`
    : booking.request
      ? `A booking request with ${organizationName} is now confirmed.`
      : `A guest booked online with ${organizationName}.`;
  const subject = isNewRequest
    ? `New booking request: ${trip}, ${when} (${booking.reference})`
    : booking.request
      ? `Booking request confirmed: ${trip}, ${when} (${booking.reference})`
      : `New online booking: ${trip}, ${when} (${booking.reference})`;
  return composeEmail({
    to,
    subject,
    blocks: [
      { kind: 'paragraph', text: intro },
      {
        kind: 'details',
        rows: [
          ['Reference', booking.reference],
          ...bookedRows(booking),
          ['Guest', guestName(booking.guest.name)],
          ['Phone', guestText(booking.guest.phone)],
          ...(email ? [['Email', email] as const] : []),
          ...(isNewRequest && booking.depositAmount !== null
            ? [
                [
                  'Deposit',
                  `${emailMoney(booking.depositAmount, booking.currency)}, paid online once you approve`,
                ] as const,
              ]
            : []),
          ['To pay on the day', emailMoney(booking.payment.balanceAmount, booking.currency)],
        ],
      },
      ...(booking.notes.trim() === ''
        ? []
        : [
            {
              kind: 'paragraph' as const,
              text: 'This guest added notes. Open the booking to read them.',
            },
          ]),
      // Typed by the guest: on the booking page, not in staff inboxes, like the notes.
      ...(booking.pickupPlace === null
        ? []
        : [
            {
              kind: 'paragraph' as const,
              text: 'Open the booking to see where to pick the guest up.',
            },
          ]),
      isNewRequest
        ? { kind: 'link', intro: 'Answer the request:', url, label: 'Open the request' }
        : { kind: 'link', intro: 'Open the booking:', url, label: 'Open the booking' },
    ],
  });
}

/** The business's contact details from its public page settings; null when not set. */
export interface BusinessContact {
  phone: string | null;
  email: string | null;
}

/**
 * Sent to the guest when their online booking is confirmed: at once for an instant booking, or
 * when the deposit is paid (owner decisions, 2026-12-08). Anyone booking can type any address, so
 * the email may reach a stranger: it carries nothing the booker wrote (no name, phone or notes),
 * and it says to ignore it if they did not book. The link is the guest's own
 * view-only booking link (owner decision), so the email says to keep it private. The business's
 * contact phone and email come from its public page settings (owner decision, 2026-12-08),
 * marked as the business's own; never its website or other links (security review).
 */
/** "To change or cancel, contact X" with the business's own contact details, when it gave any. */
function contactBlocks(
  organizationName: string,
  lead: string,
  contact: BusinessContact,
): EmailBlock[] {
  if (!contact.phone && !contact.email) {
    return [{ kind: 'paragraph', text: `${lead} ${organizationName}.` }];
  }
  return [
    { kind: 'paragraph', text: `${lead} ${organizationName}. The contact details they gave:` },
    {
      kind: 'details',
      rows: [
        ...(contact.phone ? [['Phone', singleLine(contact.phone)] as const] : []),
        ...(contact.email ? [['Email', singleLine(contact.email)] as const] : []),
      ],
    },
  ];
}

/** A stay's refund terms, for a guest who paid a deposit (ADR-0022 decision 10). */
function refundBlocks(
  { stay, depositAmount }: BookingDetail,
  organizationName: string,
): EmailBlock[] {
  if (!stay || stay.refundDays === null || depositAmount === null) return [];
  return [
    {
      kind: 'paragraph',
      text: `${refundTermsText(stay.checkIn, stay.refundDays)} If ${organizationName} cancels, you get it back in full.`,
    },
  ];
}

/** Why the guest got the email: anyone can type any address when booking. */
function ignoreBlock(organizationName: string, action: string): EmailBlock {
  return {
    kind: 'paragraph',
    text: `You received this email because this address was given when ${action} with ${organizationName} on Kumpas. If that was not you, you can ignore this email.`,
  };
}

const KEEP_PRIVATE = 'Keep this link private: anyone with it can see your booking.';

/** What every email to a guest about a request knows (ADR-0004 decision 3). */
export interface GuestRequestEmail {
  organizationName: string;
  timezone: string;
  booking: BookingDetail;
  /** The guest's own booking link. */
  url: string;
  contact?: BusinessContact;
  /** The business's look; Kumpas's when not given. */
  brand?: EmailBrand;
}

function requestRows(booking: BookingDetail, timezone: string): (readonly [string, string])[] {
  return [['Reference', booking.reference], ...bookedRows(booking, timezone)];
}

/**
 * Sent to the guest when their request is made: nothing to pay yet, and when the business replies
 * by. Like every guest email it carries nothing the booker wrote (security review, 2026-12-08).
 */
export function guestRequestReceivedEmail(
  to: string,
  {
    organizationName,
    timezone,
    booking,
    url,
    replyBy,
    brand,
  }: GuestRequestEmail & { replyBy: string },
): EmailMessage {
  organizationName = singleLine(organizationName);
  const trip = tripName(booking);
  const when = tripWhen(booking);
  const held = heldWords(booking.rental, booking.stay);
  return composeEmail({
    to,
    brand,
    subject: `Booking request sent: ${trip}, ${when} (${booking.reference})`,
    blocks: [
      { kind: 'paragraph', text: 'Hello,' },
      {
        kind: 'paragraph',
        text: `Your booking request was sent to ${organizationName}. They reply by ${replyBy} (${timezone} time), and your ${held.name} ${held.are} held until then. You pay nothing now.`,
      },
      { kind: 'details', rows: requestRows(booking, timezone) },
      ...(booking.depositAmount !== null
        ? [
            {
              kind: 'paragraph' as const,
              text: `If they approve, you pay a deposit of ${emailMoney(booking.depositAmount, booking.currency)} online to confirm.`,
            },
          ]
        : []),
      {
        kind: 'link',
        intro: `We email you when they answer. Your booking page shows the request. ${KEEP_PRIVATE}`,
        url,
        label: 'View your request',
      },
      ignoreBlock(organizationName, 'requesting a booking'),
    ],
  });
}

/**
 * Sent when the business approves a request that takes a deposit: the guest pays it on their
 * booking page by `payBy`. The email links to that page, never straight to the payment page.
 */
export function guestRequestApprovedEmail(
  to: string,
  { organizationName, timezone, booking, url, payBy, brand }: GuestRequestEmail & { payBy: string },
): EmailMessage {
  organizationName = singleLine(organizationName);
  const trip = tripName(booking);
  const when = tripWhen(booking);
  const deposit = emailMoney(booking.depositAmount ?? 0, booking.currency);
  const held = heldWords(booking.rental, booking.stay);
  return composeEmail({
    to,
    brand,
    subject: `Request approved, pay the deposit: ${trip}, ${when} (${booking.reference})`,
    blocks: [
      { kind: 'paragraph', text: 'Hello,' },
      {
        kind: 'paragraph',
        text: `${organizationName} approved your booking request. Pay the deposit of ${deposit} by ${payBy} (${timezone} time) to confirm it; otherwise your ${held.name} ${held.are} released.`,
      },
      { kind: 'details', rows: requestRows(booking, timezone) },
      {
        kind: 'link',
        intro: `Pay the deposit on your booking page. ${KEEP_PRIVATE}`,
        url,
        label: 'Pay the deposit',
      },
      ignoreBlock(organizationName, 'requesting a booking'),
    ],
  });
}

/**
 * Sent when the business declines a request. A fixed message: the business's note stays with
 * the business (owner decision, 2026-12-08).
 */
export function guestRequestDeclinedEmail(
  to: string,
  { organizationName, timezone, booking, url, contact = NO_CONTACT, brand }: GuestRequestEmail,
): EmailMessage {
  organizationName = singleLine(organizationName);
  const trip = tripName(booking);
  const when = tripWhen(booking);
  const held = heldWords(booking.rental, booking.stay);
  return composeEmail({
    to,
    brand,
    subject: `Booking request declined: ${trip}, ${when} (${booking.reference})`,
    blocks: [
      { kind: 'paragraph', text: 'Hello,' },
      {
        kind: 'paragraph',
        text: `${organizationName} could not accept your booking request. Nothing was charged, and the ${held.name} ${held.were} released.`,
      },
      { kind: 'details', rows: requestRows(booking, timezone) },
      ...contactBlocks(
        organizationName,
        `For another date or ${booking.stay ? 'room' : booking.rental ? 'item' : 'trip'}, contact`,
        contact,
      ),
      { kind: 'link', intro: KEEP_PRIVATE, url, label: 'View your request' },
      ignoreBlock(organizationName, 'requesting a booking'),
    ],
  });
}

/** Sent when the business did not answer a request in time. */
export function guestRequestExpiredEmail(
  to: string,
  { organizationName, timezone, booking, url, contact = NO_CONTACT, brand }: GuestRequestEmail,
): EmailMessage {
  organizationName = singleLine(organizationName);
  const trip = tripName(booking);
  const when = tripWhen(booking);
  const held = heldWords(booking.rental, booking.stay);
  return composeEmail({
    to,
    brand,
    subject: `Booking request expired: ${trip}, ${when} (${booking.reference})`,
    blocks: [
      { kind: 'paragraph', text: 'Hello,' },
      {
        kind: 'paragraph',
        text: `${organizationName} did not answer your booking request in time, so it expired. Nothing was charged, and the ${held.name} ${held.were} released.`,
      },
      { kind: 'details', rows: requestRows(booking, timezone) },
      ...contactBlocks(organizationName, 'To book, contact', contact),
      { kind: 'link', intro: KEEP_PRIVATE, url, label: 'View your request' },
      ignoreBlock(organizationName, 'requesting a booking'),
    ],
  });
}

const NO_CONTACT: BusinessContact = { phone: null, email: null };

export function guestConfirmationEmail(
  to: string,
  {
    organizationName,
    timezone,
    booking,
    url,
    contact = { phone: null, email: null },
    brand,
  }: {
    organizationName: string;
    timezone: string;
    booking: BookingDetail;
    url: string;
    contact?: BusinessContact;
    brand?: EmailBrand;
  },
): EmailMessage {
  organizationName = singleLine(organizationName);
  const trip = tripName(booking);
  const when = tripWhen(booking);
  const paid = booking.payment.paidAmount - booking.payment.refundedAmount;
  return composeEmail({
    to,
    brand,
    subject: `Booking confirmed: ${trip}, ${when} (${booking.reference})`,
    blocks: [
      // Never the guest's name: anyone can type any address, and the name is the one thing a
      // stranger would read that the booker wrote (security review, 2026-12-08).
      { kind: 'paragraph', text: 'Hello,' },
      { kind: 'paragraph', text: `Your booking with ${organizationName} is confirmed.` },
      {
        kind: 'details',
        rows: [
          ['Reference', booking.reference],
          ...bookedRows(booking, timezone),
          ...(paid > 0 ? [['Paid', emailMoney(paid, booking.currency)] as const] : []),
          [
            booking.stay ? 'To pay at check-in' : 'To pay on the day',
            emailMoney(booking.payment.balanceAmount, booking.currency),
          ],
        ],
      },
      {
        kind: 'link',
        intro:
          'Your booking page shows these details and what is left to pay. Keep this link private: anyone with it can see your booking.',
        url,
        label: 'View your booking',
      },
      ...pickupBlocks(booking, 'your booking page'),
      ...refundBlocks(booking, organizationName),
      ...contactBlocks(organizationName, 'To change or cancel, contact', contact),
      {
        kind: 'paragraph',
        text: `You received this email because this address was given when booking with ${organizationName} on Kumpas. If you did not make this booking, you can ignore this email.`,
      },
    ],
  });
}
