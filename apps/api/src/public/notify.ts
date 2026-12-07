import type { PrismaClient } from '@agova/db';
import { EmailSendError, type EmailSender } from '@agova/notifications';
import type { BookingDetail } from '@agova/validation';
import type { Logger } from 'pino';
import { newOnlineBookingEmail } from '../bookings/emails';
import { FixedWindowLimiter } from './rate-limit';

/** New online booking emails per organization per hour (security review, 2026-12-07). */
export const BOOKING_NOTICES_PER_ORGANIZATION_PER_HOUR = 30;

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
}

/** One notifier per app: the public page and the payment webhook share its limit. */
export function createBookingNotifier(deps: Omit<BookingNotifier, 'limiter'>): BookingNotifier {
  return {
    ...deps,
    limiter: new FixedWindowLimiter({
      max: BOOKING_NOTICES_PER_ORGANIZATION_PER_HOUR,
      windowMs: 3_600_000,
    }),
  };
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
          newOnlineBookingEmail(to, { organizationName: organization.name, booking, url }),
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

/** EmailSendError messages carry only the provider status; other errors are named, not quoted. */
function errorKind(err: unknown): string {
  if (err instanceof EmailSendError) return err.message;
  return err instanceof Error ? err.name : 'unknown error';
}
