import { composeEmail, singleLine, type EmailMessage } from '@agova/notifications';
import { GUEST_NAME_MAX_LENGTH, type BookingDetail } from '@agova/validation';

/** Longest guest-written value, in characters, that goes into a business email. */
const GUEST_TEXT_MAX_LENGTH = GUEST_NAME_MAX_LENGTH;

/** Guest-written text on one line and no longer than a name may be. */
function guestText(value: string): string {
  const flat = singleLine(value);
  return flat.length > GUEST_TEXT_MAX_LENGTH
    ? `${flat.slice(0, GUEST_TEXT_MAX_LENGTH - 1).trimEnd()}…`
    : flat;
}

// A web address or domain: "https://", "www." or "name.tld". Mail apps turn these into links, so
// a guest could otherwise put a link in staff inboxes through the name field (security review).
const LINK_LIKE = /:\/\/|www\.|[a-z0-9-]\.[a-z]{2,}\b/i;

/** The guest's name, or a pointer to the booking when it looks like a link. */
function guestName(value: string): string {
  const name = guestText(value);
  return LINK_LIKE.test(name) ? '(open the booking to see the name)' : name;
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
  const [year, month, day] = localDate.split('-').map(Number);
  const monthName = new Date(Date.UTC(year!, month! - 1, day)).toLocaleString('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });
  return `${day} ${monthName} ${year}, ${localTime}`;
}

function party({ adults, children, infants }: BookingDetail): string {
  const parts = [`${adults} adult${adults === 1 ? '' : 's'}`];
  if (children > 0) parts.push(`${children} child${children === 1 ? '' : 'ren'}`);
  if (infants > 0) parts.push(`${infants} infant${infants === 1 ? '' : 's'}`);
  return parts.join(', ');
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
  }: { organizationName: string; booking: BookingDetail; url: string },
): EmailMessage {
  organizationName = singleLine(organizationName);
  const serviceName = singleLine(booking.departure.serviceName);
  const when = localWhen(booking.departure.localDate, booking.departure.localTime);
  const email = booking.guest.email ? guestText(booking.guest.email) : null;
  return composeEmail({
    to,
    subject: `New online booking: ${serviceName}, ${when} (${booking.reference})`,
    blocks: [
      { kind: 'paragraph', text: `A guest booked online with ${organizationName}.` },
      {
        kind: 'details',
        rows: [
          ['Reference', booking.reference],
          ['Trip', serviceName],
          ['When', when],
          ['Party', party(booking)],
          ['Guest', guestName(booking.guest.name)],
          ['Phone', guestText(booking.guest.phone)],
          ...(email ? [['Email', email] as const] : []),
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
      { kind: 'link', intro: 'Open the booking:', url, label: 'Open the booking' },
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
export function guestConfirmationEmail(
  to: string,
  {
    organizationName,
    timezone,
    booking,
    url,
    contact = { phone: null, email: null },
  }: {
    organizationName: string;
    timezone: string;
    booking: BookingDetail;
    url: string;
    contact?: BusinessContact;
  },
): EmailMessage {
  organizationName = singleLine(organizationName);
  const serviceName = singleLine(booking.departure.serviceName);
  const when = localWhen(booking.departure.localDate, booking.departure.localTime);
  const paid = booking.payment.paidAmount - booking.payment.refundedAmount;
  return composeEmail({
    to,
    subject: `Booking confirmed: ${serviceName}, ${when} (${booking.reference})`,
    blocks: [
      // Never the guest's name: anyone can type any address, and the name is the one thing a
      // stranger would read that the booker wrote (security review, 2026-12-08).
      { kind: 'paragraph', text: 'Hello,' },
      { kind: 'paragraph', text: `Your booking with ${organizationName} is confirmed.` },
      {
        kind: 'details',
        rows: [
          ['Reference', booking.reference],
          ['Trip', serviceName],
          ['When', `${when} (${timezone} time)`],
          ['Party', party(booking)],
          ...(paid > 0 ? [['Paid', emailMoney(paid, booking.currency)] as const] : []),
          ['To pay on the day', emailMoney(booking.payment.balanceAmount, booking.currency)],
        ],
      },
      {
        kind: 'link',
        intro:
          'Your booking page shows these details and what is left to pay. Keep this link private: anyone with it can see your booking.',
        url,
        label: 'View your booking',
      },
      ...(contact.phone || contact.email
        ? [
            {
              kind: 'paragraph' as const,
              text: `To change or cancel, contact ${organizationName}. The contact details they gave:`,
            },
            {
              kind: 'details' as const,
              rows: [
                ...(contact.phone ? [['Phone', singleLine(contact.phone)] as const] : []),
                ...(contact.email ? [['Email', singleLine(contact.email)] as const] : []),
              ],
            },
          ]
        : [
            {
              kind: 'paragraph' as const,
              text: `To change or cancel, contact ${organizationName}.`,
            },
          ]),
      {
        kind: 'paragraph',
        text: `You received this email because this address was given when booking with ${organizationName} on AGOVA. If you did not make this booking, you can ignore this email.`,
      },
    ],
  });
}
