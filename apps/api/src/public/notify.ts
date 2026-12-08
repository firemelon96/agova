import type { PrismaClient } from '@agova/db';
import { EmailSendError, type EmailMessage, type EmailSender } from '@agova/notifications';
import type { BookingDetail } from '@agova/validation';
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
}

/**
 * Sends one email to an online booking's guest at their booking's address, with their booking
 * link (owner decisions, 2026-12-08): only when the organization has a public page (the link
 * lives there), and within the per-address, per-organization and daily limits. Best effort: a
 * failure is logged (ids and the error kind only, never the address) and never undoes the
 * booking. Never throws.
 */
async function sendGuestEmail(
  {
    db,
    sender,
    webOrigin,
    linkKey,
    guestLimiter,
    guestAddressLimiter,
    guestDailyLimiter,
  }: BookingNotifier,
  organization: { id: string },
  booking: BookingDetail,
  log: Logger,
  /** For the log: which email this is. */
  kind: string,
  build: (to: string, context: GuestEmailContext) => EmailMessage,
): Promise<void> {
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
    const inbox = inboxKey(to);
    if (guestAddressLimiter.blockedFor(inbox) !== null) {
      log.warn(
        { ...context, event: 'booking.guest_not_emailed', reason: 'address limit' },
        'Too many guest emails to this address; not sent',
      );
      return;
    }
    if (guestLimiter.blockedFor(organization.id) !== null) {
      log.warn(
        { ...context, event: 'booking.guest_not_emailed', reason: 'organization limit' },
        'Too many guest emails for this organization; not sent',
      );
      return;
    }
    if (guestDailyLimiter.blockedFor(ALL) !== null) {
      // An error, not a warning: real guests are missing their email until the day's window ends.
      log.error(
        { ...context, event: 'booking.guest_not_emailed', reason: 'daily limit' },
        'Daily limit of guest emails reached; not sent',
      );
      return;
    }
    guestAddressLimiter.hit(inbox);
    guestLimiter.hit(organization.id);
    guestDailyLimiter.hit(ALL);
    const token = bookingToken(linkKey, organization.id, booking.id);
    const url = new URL(
      `/b/${details.slug}/bookings/${encodeURIComponent(booking.reference)}?t=${encodeURIComponent(token)}`,
      webOrigin,
    ).toString();
    await sender.send(
      build(to, {
        organizationName: details.name,
        timezone: details.timezone,
        url,
        contact: {
          phone: details.profile?.contactPhone ?? null,
          email: details.profile?.contactEmail ?? null,
        },
      }),
    );
    log.info({ ...context, event: 'booking.guest_emailed' }, 'Guest emailed');
  } catch (err) {
    log.error(
      { ...context, event: 'booking.guest_email_failed', error: errorKind(err) },
      'Could not email the guest',
    );
  }
}

/** Emails the guest their confirmation with their booking link. Never throws. */
export async function notifyGuestConfirmation(
  notifier: BookingNotifier,
  organization: { id: string },
  booking: BookingDetail,
  log: Logger,
): Promise<void> {
  if (booking.status !== 'CONFIRMED') return;
  await sendGuestEmail(notifier, organization, booking, log, 'confirmed', (to, c) =>
    guestConfirmationEmail(to, { ...c, booking }),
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
    await sendGuestEmail(notifier, organization, booking, log, 'request_approved', (to, c) =>
      guestRequestApprovedEmail(to, { ...c, booking, payBy: localAt(payBy, c.timezone) }),
    );
  } else if (booking.status === 'CANCELLED') {
    await sendGuestEmail(notifier, organization, booking, log, 'request_declined', (to, c) =>
      guestRequestDeclinedEmail(to, { ...c, booking }),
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

/**
 * The inbox an address reaches, for the per-address limit: lowercased, without a "+tag", and
 * without dots for Gmail, so "a.n.a+1@gmail.com" and "ana@gmail.com" share one allowance
 * (security review, 2026-12-08). Only a limit key: the email still goes to the address given.
 */
export function inboxKey(address: string): string {
  const at = address.lastIndexOf('@');
  if (at < 1) return address.toLowerCase();
  let local = address.slice(0, at).toLowerCase();
  let domain = address.slice(at + 1).toLowerCase();
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replaceAll('.', '');
  return `${local}@${domain}`;
}

/** EmailSendError messages carry only the provider status; other errors are named, not quoted. */
function errorKind(err: unknown): string {
  if (err instanceof EmailSendError) return err.message;
  return err instanceof Error ? err.name : 'unknown error';
}
