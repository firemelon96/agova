import type { PrismaClient } from '@agova/db';
import {
  EmailSendError,
  singleLine,
  type EmailBrand,
  type EmailMessage,
  type EmailSender,
} from '@agova/notifications';
import { WEBSITE_BRAND_COLOUR_BASE, type BookingDetail } from '@agova/validation';
import type { Logger } from 'pino';
import {
  guestConfirmationEmail,
  guestRequestApprovedEmail,
  guestRequestDeclinedEmail,
  guestRequestExpiredEmail,
  guestRequestReceivedEmail,
  localWhen,
  newOnlineBookingEmail,
  type BusinessContact,
} from '../bookings/emails';
import { toLocal } from '../departures/local-time';
import { inboxKey } from '../inbox';
import { getPublicWebsite } from '../website/service';
import { bookingToken } from './bookings';
import { FixedWindowLimiter } from './rate-limit';

/** New online booking emails per organization per hour (security review, 2026-12-07). */
export const BOOKING_NOTICES_PER_ORGANIZATION_PER_HOUR = 30;

/**
 * Guest confirmation emails per organization per hour, and per address per hour (owner decision,
 * 2026-12-08). Anyone booking can type any address: these keep the public page from being used
 * to send email to strangers, or to use up the quota that sign-in emails share.
 */
export const GUEST_CONFIRMATIONS_PER_ORGANIZATION_PER_HOUR = 30;
export const GUEST_CONFIRMATIONS_PER_ADDRESS_PER_HOUR = 3;
/**
 * Guest confirmation emails per day across all organizations (owner decision, 2026-12-08): well
 * below the email provider's daily quota, which sign-in and password-reset emails share.
 */
export const GUEST_CONFIRMATIONS_PER_DAY = 50;
const ALL = 'all';

export { inboxKey };

export interface BookingNotifier {
  db: PrismaClient;
  sender: EmailSender;
  /** The web app's origin, for the link to the booking. */
  webOrigin: string;
  /**
   * Notices per organization (security review): someone booking from many addresses cannot
   * flood an organization's inboxes or use up the email quota that sign-in emails share.
   */
  limiter: FixedWindowLimiter;
  /** Signs the guest's booking link in their confirmation email (bookingLinkKey). */
  linkKey: Buffer;
  /** Guest confirmations per organization, and per address (lowercased). */
  guestLimiter: FixedWindowLimiter;
  guestAddressLimiter: FixedWindowLimiter;
  /** Guest confirmations across all organizations, per day. */
  guestDailyLimiter: FixedWindowLimiter;
}

/** One notifier per app: the public page, the payment webhook and the hold sweep share its limits. */
export function createBookingNotifier(
  deps: Omit<
    BookingNotifier,
    'limiter' | 'guestLimiter' | 'guestAddressLimiter' | 'guestDailyLimiter'
  >,
): BookingNotifier {
  const hourly = (max: number) => new FixedWindowLimiter({ max, windowMs: 3_600_000 });
  return {
    ...deps,
    limiter: hourly(BOOKING_NOTICES_PER_ORGANIZATION_PER_HOUR),
    guestLimiter: hourly(GUEST_CONFIRMATIONS_PER_ORGANIZATION_PER_HOUR),
    guestAddressLimiter: hourly(GUEST_CONFIRMATIONS_PER_ADDRESS_PER_HOUR),
    guestDailyLimiter: new FixedWindowLimiter({
      max: GUEST_CONFIRMATIONS_PER_DAY,
      windowMs: 24 * 3_600_000,
    }),
  };
}

/**
 * Everything sent when an online booking is confirmed: the business's email and the guest's.
 * Called once per booking, where it becomes confirmed (the public page for instant bookings, the
 * payment webhook or the hold sweep for deposits). Never throws.
 */
export async function notifyBookingConfirmed(
  notifier: BookingNotifier,
  organization: { id: string; name: string },
  booking: BookingDetail,
  log: Logger,
): Promise<void> {
  await Promise.all([
    notifyNewOnlineBooking(notifier, organization, booking, log),
    notifyGuestConfirmation(notifier, organization, booking, log),
  ]);
}

/**
 * Emails a new online booking to the organization's owner and admins (owner decisions,
 * 2026-12-07). Only verified addresses: an invited admin who has not accepted may have a
 * mistyped one, and the email carries the guest's phone. Best effort, after the booking is saved
 * and answered: a failure is logged (ids and the error kind only) and never undoes the booking;
 * staff still see it in the manifest. Never throws: it runs without anyone awaiting it, and an
 * unhandled rejection would stop the API.
 */
export async function notifyNewOnlineBooking(
  { db, sender, webOrigin, limiter }: BookingNotifier,
  organization: { id: string; name: string },
  booking: BookingDetail,
  log: Logger,
  /** For a new request: when it must be answered by, local time. */
  request: { replyBy: string } | null = null,
): Promise<void> {
  const context = { organizationId: organization.id, bookingId: booking.id };
  try {
    if (limiter.hit(organization.id) !== null) {
      log.warn(
        { ...context, event: 'booking.notification_suppressed' },
        'Too many online booking emails for this organization; not sent',
      );
      return;
    }
    const members = await db.membership.findMany({
      where: {
        organizationId: organization.id,
        role: { in: ['OWNER', 'ADMIN'] },
        user: { emailVerified: true },
      },
      select: { user: { select: { email: true } } },
    });
    const recipients = [...new Set(members.map((m) => m.user.email))];
    const url = `${webOrigin}/o/${organization.id}/bookings/${booking.id}`;
    // Each message is built and sent inside its own promise, so a throw becomes a rejection.
    const results = await Promise.allSettled(
      recipients.map(async (to) =>
        sender.send(
          newOnlineBookingEmail(to, {
            organizationName: organization.name,
            booking,
            url,
            replyBy: request?.replyBy ?? null,
          }),
        ),
      ),
    );
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length > 0) {
      log.error(
        {
          ...context,
          event: 'booking.notification_failed',
          failed: failed.length,
          of: results.length,
          error: errorKind(failed[0]!.reason),
        },
        'Online booking email failed to send',
      );
    } else {
      log.info(
        { ...context, event: 'booking.notified', recipients: results.length },
        'Online booking emailed',
      );
    }
  } catch (err) {
    log.error(
      { ...context, event: 'booking.notification_failed', error: errorKind(err) },
      'Could not email an online booking',
    );
  }
}

/** What a guest email is built from: the business's page details and the guest's link. */
interface GuestEmailContext {
  organizationName: string;
  timezone: string;
  url: string;
  contact: BusinessContact;
  brand: EmailBrand;
}

/** Kumpas's blue: a business without a published website (owner decision, 2026-12-13). */
const DEFAULT_BRAND_COLOUR = '#2563eb';

/**
 * How a business's emails to its guests look (owner decision, 2026-12-13): its name, and with a
 * published website its brand colour and heading font. No logo: emails load nothing remote
 * (owner decision, 2026-12-08). Colours come only from the website palette, never from stored
 * content. A website that cannot be read leaves the plain look: the email still goes.
 */
async function guestBrand(
  { db }: BookingNotifier,
  organizationId: string,
  name: string,
  log: Logger,
  context: object,
): Promise<EmailBrand> {
  const plain: EmailBrand = { name, colour: DEFAULT_BRAND_COLOUR, serif: false };
  try {
    // No photo storage: the pictures are not used.
    const { website } = await getPublicWebsite(db, null, organizationId);
    if (!website) return plain;
    return {
      name,
      colour: WEBSITE_BRAND_COLOUR_BASE[website.content.brandColour],
      serif: website.content.fontPairing === 'classic',
    };
  } catch (err) {
    log.warn(
      { ...context, event: 'booking.guest_email_plain', error: errorKind(err) },
      'Could not read the website for the guest email; sent in the plain look',
    );
    return plain;
  }
}

/**
 * Sends one email to an online booking's guest at their booking's address, with their booking
 * link (owner decisions, 2026-12-08): only when the organization has a public page (the link
 * lives there), and within the per-address, per-organization and daily limits. Best effort: a
 * failure is logged (ids and the error kind only, never the address) and never undoes the
 * booking. Never throws.
 */
async function sendGuestEmail(
  notifier: BookingNotifier,
  organization: { id: string },
  booking: BookingDetail,
  log: Logger,
  /** For the log: which email this is. */
  kind: string,
  build: (to: string, context: GuestEmailContext) => EmailMessage,
  /**
   * False for the answer to a request (approved, declined, then confirmed): staff send it, one
   * at a time, to a guest who asked, so strangers cannot set it off; it neither waits for nor
   * uses the guest limits (owner decision, 2026-12-08, security review).
   */
  limited = true,
): Promise<void> {
  const { db, sender, webOrigin, linkKey } = notifier;
  const context = { organizationId: organization.id, bookingId: booking.id, kind };
  const to = booking.guest.email;
  if (booking.source !== 'ONLINE' || !to) return;
  try {
    const details = await db.organization.findUniqueOrThrow({
      where: { id: organization.id },
      select: {
        name: true,
        slug: true,
        timezone: true,
        profile: { select: { contactPhone: true, contactEmail: true } },
      },
    });
    if (details.slug === null) {
      log.info({ ...context, event: 'booking.guest_not_emailed', reason: 'no public page' });
      return;
    }
    // Checked first and counted only when sent, so emails refused for one address do not use
    // up the organization's allowance for its other guests (security review, 2026-12-08).
    if (limited && !takeGuestAllowance(notifier, organization.id, inboxKey(to), log, context)) {
      return;
    }
    const token = bookingToken(linkKey, organization.id, booking.id);
    const url = new URL(
      `/b/${details.slug}/bookings/${encodeURIComponent(booking.reference)}?t=${encodeURIComponent(token)}`,
      webOrigin,
    ).toString();
    const name = singleLine(details.name);
    const contactEmail = details.profile?.contactEmail ?? null;
    const message = build(to, {
      organizationName: details.name,
      timezone: details.timezone,
      url,
      contact: { phone: details.profile?.contactPhone ?? null, email: contactEmail },
      brand: await guestBrand(notifier, organization.id, name, log, context),
    });
    // Sent under the business's name, and replies reach the business (owner decision,
    // 2026-12-13). The address stays Kumpas's own, the only one verified to send.
    await sender.send({
      ...message,
      senderName: name,
      ...(contactEmail ? { replyTo: contactEmail } : {}),
    });
    log.info({ ...context, event: 'booking.guest_emailed' }, 'Guest emailed');
  } catch (err) {
    log.error(
      { ...context, event: 'booking.guest_email_failed', error: errorKind(err) },
      'Could not email the guest',
    );
  }
}

/**
 * Takes one guest email from the per-inbox, per-organization and daily allowances, or logs why
 * not and returns false. Checked first and counted only when all allow it, so emails refused for
 * one address do not use up the organization's allowance for its other guests (security review,
 * 2026-12-08).
 */
function takeGuestAllowance(
  { guestLimiter, guestAddressLimiter, guestDailyLimiter }: BookingNotifier,
  organizationId: string,
  inbox: string,
  log: Logger,
  context: object,
): boolean {
  if (guestAddressLimiter.blockedFor(inbox) !== null) {
    log.warn(
      { ...context, event: 'booking.guest_not_emailed', reason: 'address limit' },
      'Too many guest emails to this address; not sent',
    );
    return false;
  }
  if (guestLimiter.blockedFor(organizationId) !== null) {
    log.warn(
      { ...context, event: 'booking.guest_not_emailed', reason: 'organization limit' },
      'Too many guest emails for this organization; not sent',
    );
    return false;
  }
  if (guestDailyLimiter.blockedFor(ALL) !== null) {
    // An error, not a warning: real guests are missing their email until the day's window ends.
    log.error(
      { ...context, event: 'booking.guest_not_emailed', reason: 'daily limit' },
      'Daily limit of guest emails reached; not sent',
    );
    return false;
  }
  guestAddressLimiter.hit(inbox);
  guestLimiter.hit(organizationId);
  guestDailyLimiter.hit(ALL);
  return true;
}

/** Emails the guest their confirmation with their booking link. Never throws. */
export async function notifyGuestConfirmation(
  notifier: BookingNotifier,
  organization: { id: string },
  booking: BookingDetail,
  log: Logger,
): Promise<void> {
  if (booking.status !== 'CONFIRMED') return;
  // A request's confirmation answers it (approved, or its deposit paid after approval).
  await sendGuestEmail(
    notifier,
    organization,
    booking,
    log,
    'confirmed',
    (to, c) => guestConfirmationEmail(to, { ...c, booking }),
    booking.request === null,
  );
}

/** A local "8 Dec 2026, 08:00" for an instant, in the organization's timezone. */
function localAt(iso: string, timezone: string): string {
  const local = toLocal(new Date(iso), timezone);
  return localWhen(local.date, local.time);
}

/**
 * A guest's new request (ADR-0004 decision 3): the owner and admins are asked to answer it, and
 * the guest is told when to expect the answer. Never throws.
 */
export async function notifyRequestReceived(
  notifier: BookingNotifier,
  organization: { id: string; name: string; timezone: string },
  booking: BookingDetail,
  log: Logger,
): Promise<void> {
  const replyBy = booking.holdExpiresAt;
  if (booking.request === null || booking.status !== 'PENDING' || replyBy === null) return;
  await Promise.all([
    notifyNewOnlineBooking(notifier, organization, booking, log, {
      replyBy: localAt(replyBy, organization.timezone),
    }),
    sendGuestEmail(notifier, organization, booking, log, 'request_received', (to, c) =>
      guestRequestReceivedEmail(to, { ...c, booking, replyBy: localAt(replyBy, c.timezone) }),
    ),
  ]);
}

/**
 * Tells the guest how the business answered their request: confirmed, approved with a deposit to
 * pay, or declined. Called once, when the answer changes the booking. Never throws.
 */
export async function notifyRequestAnswered(
  notifier: BookingNotifier,
  organization: { id: string },
  booking: BookingDetail,
  log: Logger,
): Promise<void> {
  if (booking.request === null) return;
  if (booking.status === 'CONFIRMED') {
    await notifyGuestConfirmation(notifier, organization, booking, log);
  } else if (booking.status === 'PENDING' && booking.holdExpiresAt !== null) {
    const payBy = booking.holdExpiresAt;
    await sendGuestEmail(
      notifier,
      organization,
      booking,
      log,
      'request_approved',
      (to, c) =>
        guestRequestApprovedEmail(to, { ...c, booking, payBy: localAt(payBy, c.timezone) }),
      false,
    );
  } else if (booking.status === 'CANCELLED') {
    await sendGuestEmail(
      notifier,
      organization,
      booking,
      log,
      'request_declined',
      (to, c) => guestRequestDeclinedEmail(to, { ...c, booking }),
      false,
    );
  }
}

/** Tells the guest the business did not answer their request in time. Never throws. */
export async function notifyRequestExpired(
  notifier: BookingNotifier,
  organization: { id: string },
  booking: BookingDetail,
  log: Logger,
): Promise<void> {
  if (booking.request === null || booking.status !== 'EXPIRED') return;
  await sendGuestEmail(notifier, organization, booking, log, 'request_expired', (to, c) =>
    guestRequestExpiredEmail(to, { ...c, booking }),
  );
}

/** EmailSendError messages carry only the provider status; other errors are named, not quoted. */
function errorKind(err: unknown): string {
  if (err instanceof EmailSendError) return err.message;
  return err instanceof Error ? err.name : 'unknown error';
}
