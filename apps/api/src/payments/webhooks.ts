import { timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@agova/db';
import {
  GatewayError,
  openSecret,
  parsePayMongoEvent,
  verifyPayMongoSignature,
  type GatewayEvent,
  type PaymentGatewayClient,
} from '@agova/payments';
import type { Logger } from 'pino';
import { organizationIdSchema } from '@agova/validation';
import express, { Router } from 'express';
import { loadDetail } from '../bookings/bookings';
import { isDeadlock } from '../bookings/listing-lock';
import { BookingsBusyError } from '../bookings/unit-holds';
import { sendError } from '../errors';
import { notifyBookingConfirmed, type BookingNotifier } from '../public/notify';
import { secretKeyContext, webhookSecretContext } from './gateway';
import {
  applyPaidCheckout,
  confirmedNow,
  gatewayFailure,
  LATE_CONFIRMATION_REASON,
  settleLogLevel,
  type SettleOutcome,
} from './settle';

// PayMongo webhooks (ADR-0005 part 5), at /api/v1/webhooks/paymongo/:organizationId/:token (the
// connection's own address, `webhookToken`), or without the token for a connection made before
// tokens. Only the verified webhook confirms a payment; a guest returning from the checkout
// proves nothing.
//
// Trust: the organization comes from the path and is proven by its own webhook secret; the token
// only has to name the current connection, so a webhook left from an earlier one is refused. The
// payment is found by the checkout id within that organization. The event's metadata is never
// read: a business controls its own PayMongo account and could name another's booking there.

/** A connection's webhook token, as `newWebhookToken` makes it. */
const WEBHOOK_TOKEN = /^[A-Za-z0-9_-]{32}$/;

/** The address names the current connection: both without a token, or the same token. */
function sameToken(sent: string | null, stored: string | null): boolean {
  if (sent === null || stored === null) return sent === stored;
  const a = Buffer.from(sent);
  const b = Buffer.from(stored);
  return a.length === b.length && timingSafeEqual(a, b);
}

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
  for (let attempt = 1; ; attempt++) {
    try {
      return await applyOnce(db, organizationId, event);
    } catch (err) {
      // Rooms taken again for a late deposit, while another booking of them is being saved. It
      // rolled back whole, so it is tried again at once instead of waiting for PayMongo's retry.
      if (attempt >= 3 || !(err instanceof BookingsBusyError || isDeadlock(err))) throw err;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}

function applyOnce(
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
    // The hold sweep may hold the booking while it asks PayMongo; PayMongo waits 30 seconds
    // for an answer: a checkout read (4 s), waiting for a connection (2 s) and this.
    { timeout: WEBHOOK_TRANSACTION_MS },
  );
}

/** Longer than the default 5 seconds: see applyGatewayEvent. */
const WEBHOOK_TRANSACTION_MS = 22_000;

/** The read of a checkout (below); with the transaction, inside PayMongo's 30-second wait. */
const CHECKOUT_READ_MS = 4_000;

/** The promise's answer, or UNAVAILABLE after `ms` (the call itself ends on its own timeout). */
function withinMs<T>(ms: number, promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new GatewayError('UNAVAILABLE', 'PayMongo did not answer in time.')),
      ms,
    );
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * A paid-checkout event can come without a paid payment in it: PayMongo sent one with test keys
 * (2026-12-07), and the hold sweep found that checkout paid 12 minutes later. So AGOVA asks
 * PayMongo for the checkout at once, with the organization's own key, and uses the answer when it
 * shows the payment. The id asked for is the event's (the client checks the answer's), and the
 * organization is the one the signature proved. Any failure keeps the event as it came: the hold
 * sweep still asks PayMongo before releasing the seats.
 *
 * PayMongo is asked only for a new event naming a checkout this organization has an unpaid
 * attempt for, so a replayed or made-up event costs no call with the business's key (the
 * signature's timestamp is not checked). The checkout id asked for is then one AGOVA stored from
 * PayMongo. The read has its own short limit: with the transaction after it, the answer must
 * reach PayMongo within its 30 seconds.
 */
async function withPaymentFromPayMongo(
  db: PrismaClient,
  organizationId: string,
  client: PaymentGatewayClient,
  openSecretKey: () => string,
  event: GatewayEvent,
  log: Logger,
  logFields: Record<string, unknown>,
): Promise<GatewayEvent> {
  const sent = event.paidCheckout;
  if (!sent || sent.payment) return event;
  const [seen, attempt] = await Promise.all([
    db.webhookEvent.findUnique({
      where: {
        organizationId_provider_eventId: {
          organizationId,
          provider: 'PAYMONGO',
          eventId: event.id,
        },
      },
      select: { id: true },
    }),
    db.payment.findFirst({
      where: {
        organizationId,
        provider: 'PAYMONGO',
        providerReference: sent.checkoutId,
        status: { not: 'SUCCEEDED' },
      },
      select: { id: true },
    }),
  ]);
  if (seen || !attempt) return event;
  try {
    const checkout = await withinMs(
      CHECKOUT_READ_MS,
      client.getCheckout(openSecretKey(), sent.checkoutId),
    );
    log.info(
      { ...logFields, event: 'webhook.checkout_read', paid: checkout.payment !== null },
      'Paid event without its payment: asked PayMongo',
    );
    return checkout.payment ? { ...event, paidCheckout: checkout } : event;
  } catch (err) {
    log.warn(
      { ...logFields, event: 'webhook.checkout_read_failed', ...gatewayFailure(err) },
      'Paid event without its payment: PayMongo could not be asked',
    );
    return event;
  }
}

export interface WebhooksRouterDeps {
  db: PrismaClient;
  /** From PAYMENT_KEYS_SECRET; null: payments are off and no webhook can be verified. */
  keysKey: Buffer | null;
  /** Asks PayMongo for a checkout when a paid event comes without its payment. */
  client: PaymentGatewayClient;
  /**
   * Production: live keys only (ADR-0005). Events of a test account (connected before the rule,
   * or copied from another server) are answered but never applied: test mode moves no money.
   */
  liveKeysOnly: boolean;
  notifier: BookingNotifier;
}

/** Mounted before express.json(): the signature covers the raw body, byte for byte. */
export function webhooksRouter({
  db,
  keysKey,
  client,
  liveKeysOnly,
  notifier,
}: WebhooksRouterDeps): Router {
  const router = Router();

  router.post(
    ['/paymongo/:organizationId', '/paymongo/:organizationId/:token'],
    express.raw({ type: () => true, limit: MAX_BODY }),
    async (req, res) => {
      const organizationId = organizationIdSchema.safeParse(req.params['organizationId']);
      const sentToken: unknown = req.params['token'];
      const token = typeof sentToken === 'string' ? sentToken : null;
      if (!organizationId.success || (token !== null && !WEBHOOK_TOKEN.test(token))) {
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
          webhookToken: true,
          webhookSecretCiphertext: true,
          secretKeyCiphertext: true,
          organization: { select: { id: true, name: true, timezone: true, currency: true } },
        },
      });
      if (!gateway || !sameToken(token, gateway.webhookToken)) {
        // Answered like a bad signature: the address does not say whether the organization exists,
        // or which connection is current.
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
      if (liveKeysOnly && gateway.mode === 'TEST') {
        // Answered, so PayMongo does not disable the webhook; never applied.
        req.log.error(
          { ...log, event: 'webhook.test_account_refused' },
          'Test-mode event not accepted on this server',
        );
        res.status(200).json({ received: true });
        return;
      }

      const complete = await withPaymentFromPayMongo(
        db,
        orgId,
        client,
        () => openSecret(keysKey, gateway.secretKeyCiphertext, secretKeyContext(orgId)),
        event,
        req.log,
        log,
      );
      const result = await applyGatewayEvent(db, orgId, complete);
      const level = settleLogLevel(result.outcome);
      req.log[level]({ ...log, event: 'webhook.processed', ...result }, 'Webhook processed');
      res.status(200).json({ received: true });

      if (confirmedNow(result)) {
        // After the answer, like the public page: email never delays or undoes a confirmation.
        const organization = gateway.organization;
        loadDetail(db, organization, result.bookingId)
          .then((booking) => notifyBookingConfirmed(notifier, organization, booking, req.log))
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
