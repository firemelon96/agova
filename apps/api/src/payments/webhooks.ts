import type { PrismaClient } from '@agova/db';
import {
  openSecret,
  parsePayMongoEvent,
  verifyPayMongoSignature,
  type GatewayEvent,
} from '@agova/payments';
import { organizationIdSchema } from '@agova/validation';
import express, { Router } from 'express';
import { loadDetail } from '../bookings/bookings';
import { sendError } from '../errors';
import { notifyNewOnlineBooking, type BookingNotifier } from '../public/notify';
import { webhookSecretContext } from './gateway';
import {
  applyPaidCheckout,
  confirmedNow,
  LATE_CONFIRMATION_REASON,
  settleLogLevel,
  type SettleOutcome,
} from './settle';

// PayMongo webhooks (ADR-0005 part 5), at /api/v1/webhooks/paymongo/:organizationId. Only the
// verified webhook confirms a payment; a guest returning from the checkout proves nothing.
//
// Trust: the organization comes from the path and is proven by its own webhook secret. The
// payment is found by the checkout id within that organization. The event's metadata is never
// read: a business controls its own PayMongo account and could name another's booking there.

/** Webhook bodies are small; PayMongo sends one event per request. */
const MAX_BODY = '256kb';

export type WebhookOutcome = SettleOutcome | 'DUPLICATE' | 'IGNORED';

export interface WebhookResult {
  outcome: WebhookOutcome;
  bookingId?: string;
  paymentId?: string;
}

export { LATE_CONFIRMATION_REASON };

/**
 * Applies a verified event once, in one transaction: the event id is stored first (a repeat finds
 * it and changes nothing), then a paid checkout is applied (applyPaidCheckout).
 */
export async function applyGatewayEvent(
  db: PrismaClient,
  organizationId: string,
  event: GatewayEvent,
): Promise<WebhookResult> {
  return db.$transaction(
    async (tx) => {
      const stored = await tx.webhookEvent.createMany({
        data: [{ provider: 'PAYMONGO', eventId: event.id, organizationId, type: event.type }],
        skipDuplicates: true,
      });
      if (stored.count === 0) return { outcome: 'DUPLICATE' };
      const result: WebhookResult = event.paidCheckout
        ? await applyPaidCheckout(tx, organizationId, event.paidCheckout)
        : { outcome: 'IGNORED' };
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
    },
    // The hold sweep may hold the booking while it asks PayMongo (up to its own timeout);
    // PayMongo waits 30 seconds for an answer.
    { timeout: WEBHOOK_TRANSACTION_MS },
  );
}

/** Longer than the default 5 seconds: see applyGatewayEvent. */
const WEBHOOK_TRANSACTION_MS = 25_000;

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
      const level = settleLogLevel(result.outcome);
      req.log[level]({ ...log, event: 'webhook.processed', ...result }, 'Webhook processed');
      res.status(200).json({ received: true });

      if (confirmedNow(result)) {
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
