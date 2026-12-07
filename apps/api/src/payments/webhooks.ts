import type { PrismaClient } from '@agova/db';
import {
  openSecret,
  parsePayMongoEvent,
  verifyPayMongoSignature,
  type GatewayEvent,
} from '@agova/payments';
import { organizationIdSchema } from '@agova/validation';
import express, { Router } from 'express';
import { lockBooking, loadDetail, type Tx } from '../bookings/bookings';
import { sendError } from '../errors';
import { notifyNewOnlineBooking, type BookingNotifier } from '../public/notify';
import { webhookSecretContext } from './gateway';

// PayMongo webhooks (ADR-0005 part 5), at /api/v1/webhooks/paymongo/:organizationId. Only the
// verified webhook confirms a payment; a guest returning from the checkout proves nothing.
//
// Trust: the organization comes from the path and is proven by its own webhook secret. The
// payment is found by the checkout id within that organization. The event's metadata is never
// read: a business controls its own PayMongo account and could name another's booking there.

/** Webhook bodies are small; PayMongo sends one event per request. */
const MAX_BODY = '256kb';

export type WebhookOutcome =
  | 'DUPLICATE'
  | 'IGNORED'
  | 'UNKNOWN_CHECKOUT'
  | 'NO_PAID_PAYMENT'
  | 'AMOUNT_MISMATCH'
  | 'ALREADY_PAID'
  | 'CONFIRMED'
  | 'CONFIRMED_LATE'
  | 'RECORDED'
  | 'REFUND_DUE';

export interface WebhookResult {
  outcome: WebhookOutcome;
  bookingId?: string;
  paymentId?: string;
}

export const LATE_CONFIRMATION_REASON = 'Deposit paid after the hold ended; seats taken again.';

/**
 * Applies a verified event once, in one transaction: the event id is stored first (a repeat finds
 * it and changes nothing), then the payment and its booking are locked and updated.
 *
 * A paid checkout:
 * - its amount and currency must equal the payment's, or nothing changes (logged for staff);
 * - the payment becomes SUCCEEDED with its method, time and PayMongo payment id;
 * - a PENDING booking becomes CONFIRMED and its hold ends;
 * - an EXPIRED booking takes its seats again if they are free (CONFIRMED), else stays EXPIRED;
 * - a CANCELLED booking stays cancelled.
 * In the last two cases the money shows as owed back ("Refund due", from the payment summary).
 */
export async function applyGatewayEvent(
  db: PrismaClient,
  organizationId: string,
  event: GatewayEvent,
): Promise<WebhookResult> {
  return db.$transaction(async (tx) => {
    const stored = await tx.webhookEvent.createMany({
      data: [{ provider: 'PAYMONGO', eventId: event.id, organizationId, type: event.type }],
      skipDuplicates: true,
    });
    if (stored.count === 0) return { outcome: 'DUPLICATE' };
    const done = async (result: WebhookResult) => {
      await tx.webhookEvent.update({
        where: {
          organizationId_provider_eventId: {
            organizationId,
            provider: 'PAYMONGO',
            eventId: event.id,
          },
        },
        data: { processedAt: new Date() },
      });
      return result;
    };

    const paid = event.paidCheckout;
    if (!paid) return done({ outcome: 'IGNORED' });
    const attempt = await tx.payment.findFirst({
      where: { organizationId, provider: 'PAYMONGO', providerReference: paid.checkoutId },
      select: { id: true, bookingId: true },
    });
    if (!attempt) return done({ outcome: 'UNKNOWN_CHECKOUT' });
    const ids = { bookingId: attempt.bookingId, paymentId: attempt.id };
    if (!paid.payment) return done({ outcome: 'NO_PAID_PAYMENT', ...ids });

    // The booking first, as every change to a booking or its payments does.
    const booking = await lockBooking(tx, { id: organizationId }, attempt.bookingId);
    if (!booking) return done({ outcome: 'UNKNOWN_CHECKOUT' });
    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: attempt.id },
      select: { status: true, amount: true, currency: true },
    });
    if (payment.status === 'SUCCEEDED') return done({ outcome: 'ALREADY_PAID', ...ids });
    if (payment.amount !== paid.payment.amount || payment.currency !== paid.payment.currency) {
      return done({ outcome: 'AMOUNT_MISMATCH', ...ids });
    }

    await tx.payment.update({
      where: { id: attempt.id },
      data: {
        status: 'SUCCEEDED',
        method: paid.payment.method,
        receivedAt: paid.payment.paidAt ?? new Date(),
        reference: paid.payment.id.slice(0, 100),
      },
    });

    if (booking.status === 'PENDING') {
      await confirm(tx, attempt.bookingId, 'PENDING', null);
      return done({ outcome: 'CONFIRMED', ...ids });
    }
    if (booking.status === 'EXPIRED') {
      // The hold ended and its seats went back: take them again only if they are still free,
      // with the same guards as a new booking (a private trip needs the departure empty).
      const retaken = booking.isPrivate
        ? await tx.$executeRaw`
            UPDATE departure
            SET "seatsTaken" = capacity, "isPrivate" = true, "updatedAt" = now()
            WHERE id = ${booking.departureId}::uuid AND "organizationId" = ${organizationId}::uuid
              AND status = 'SCHEDULED' AND "startsAt" > now() AND NOT "isPrivate"
              AND "seatsTaken" = 0`
        : await tx.$executeRaw`
            UPDATE departure
            SET "seatsTaken" = "seatsTaken" + ${booking.seatsHeld}, "updatedAt" = now()
            WHERE id = ${booking.departureId}::uuid AND "organizationId" = ${organizationId}::uuid
              AND status = 'SCHEDULED' AND "startsAt" > now() AND NOT "isPrivate"
              AND "seatsTaken" + ${booking.seatsHeld} <= capacity`;
      if (retaken === 1) {
        await confirm(tx, attempt.bookingId, 'EXPIRED', LATE_CONFIRMATION_REASON);
        return done({ outcome: 'CONFIRMED_LATE', ...ids });
      }
      return done({ outcome: 'REFUND_DUE', ...ids });
    }
    if (booking.status === 'CANCELLED') return done({ outcome: 'REFUND_DUE', ...ids });
    return done({ outcome: 'RECORDED', ...ids });
  });
}

async function confirm(
  tx: Tx,
  bookingId: string,
  fromStatus: 'PENDING' | 'EXPIRED',
  reason: string | null,
): Promise<void> {
  await tx.booking.update({
    where: { id: bookingId },
    data: {
      status: 'CONFIRMED',
      holdExpiresAt: null,
      statusChanges: { create: { fromStatus, toStatus: 'CONFIRMED', reason, changedById: null } },
    },
  });
}

export interface WebhooksRouterDeps {
  db: PrismaClient;
  /** From PAYMENT_KEYS_SECRET; null: payments are off and no webhook can be verified. */
  keysKey: Buffer | null;
  notifier: BookingNotifier;
}

/** Mounted before express.json(): the signature covers the raw body, byte for byte. */
export function webhooksRouter({ db, keysKey, notifier }: WebhooksRouterDeps): Router {
  const router = Router();

  router.post(
    '/paymongo/:organizationId',
    express.raw({ type: () => true, limit: MAX_BODY }),
    async (req, res) => {
      const organizationId = organizationIdSchema.safeParse(req.params['organizationId']);
      if (!organizationId.success) {
        sendError(res, 404, 'NOT_FOUND', 'Not found');
        return;
      }
      const orgId = organizationId.data;
      if (keysKey === null) {
        sendError(res, 503, 'UNAVAILABLE', 'Payments are not set up');
        return;
      }
      const gateway = await db.organizationGateway.findUnique({
        where: { organizationId: orgId },
        select: {
          mode: true,
          webhookSecretCiphertext: true,
          organization: { select: { id: true, name: true, timezone: true, currency: true } },
        },
      });
      if (!gateway) {
        // Answered like a bad signature: the address does not say whether the organization exists.
        sendError(res, 401, 'UNAUTHENTICATED', 'Invalid signature');
        return;
      }
      // Throws on a sealed value that cannot be read: a 500, so PayMongo retries after a fix.
      const secret = openSecret(
        keysKey,
        gateway.webhookSecretCiphertext,
        webhookSecretContext(orgId),
      );
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const signature = req.headers['paymongo-signature'];
      if (
        !verifyPayMongoSignature(
          typeof signature === 'string' ? signature : undefined,
          raw,
          secret,
          gateway.mode,
        )
      ) {
        req.log.warn({ event: 'webhook.bad_signature', organizationId: orgId }, 'Webhook refused');
        sendError(res, 401, 'UNAUTHENTICATED', 'Invalid signature');
        return;
      }

      let event: GatewayEvent | null = null;
      try {
        event = parsePayMongoEvent(JSON.parse(raw.toString('utf8')));
      } catch {
        event = null;
      }
      if (!event) {
        // Signed by PayMongo but not understood. Retrying sends the same bytes, and refusing
        // them would get the webhook disabled after three events, losing every later payment.
        // So it is answered 200 and logged as an error for the operator; the hold expiry (part 6)
        // asks PayMongo about each pending checkout before releasing it.
        req.log.error(
          { event: 'webhook.unreadable', organizationId: orgId },
          'Webhook not understood',
        );
        res.status(200).json({ received: true });
        return;
      }
      const log = { organizationId: orgId, eventId: event.id, type: event.type };
      if (event.livemode !== (gateway.mode === 'LIVE')) {
        // A test event for a live account (or the reverse) never moves real bookings.
        req.log.warn({ ...log, event: 'webhook.mode_mismatch' }, 'Webhook mode does not match');
        res.status(200).json({ received: true });
        return;
      }

      const result = await applyGatewayEvent(db, orgId, event);
      // Errors need staff: money that does not match, or money owed back. Warnings are worth a
      // look: an unknown checkout, or a payment on a booking that was already settled.
      const level =
        result.outcome === 'AMOUNT_MISMATCH' || result.outcome === 'REFUND_DUE'
          ? 'error'
          : result.outcome === 'UNKNOWN_CHECKOUT' || result.outcome === 'RECORDED'
            ? 'warn'
            : 'info';
      req.log[level]({ ...log, event: 'webhook.processed', ...result }, 'Webhook processed');
      res.status(200).json({ received: true });

      if (
        (result.outcome === 'CONFIRMED' || result.outcome === 'CONFIRMED_LATE') &&
        result.bookingId
      ) {
        // After the answer, like the public page: email never delays or undoes a confirmation.
        const organization = gateway.organization;
        loadDetail(db, organization, result.bookingId)
          .then((booking) => notifyNewOnlineBooking(notifier, organization, booking, req.log))
          .catch((err: unknown) =>
            req.log.warn(
              {
                event: 'webhook.notify_failed',
                organizationId: orgId,
                errorName: err instanceof Error ? err.name : typeof err,
              },
              'New online booking email not sent',
            ),
          );
      }
    },
  );

  return router;
}
