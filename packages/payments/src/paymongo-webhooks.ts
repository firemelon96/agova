import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { GatewayCheckout, GatewayEvent, GatewayMode, GatewayPaymentMethod } from './types';

// PayMongo webhooks (ADR-0005 part 5): the signature check and the event, translated into the
// provider-neutral GatewayEvent. Nothing here trusts the body before the signature passed.

const HEX_SHA256 = /^[0-9a-f]{64}$/i;
const MAX_HEADER_LENGTH = 1000;

function hmacHex(secret: string, ...parts: (string | Buffer)[]): string {
  const mac = createHmac('sha256', secret);
  for (const part of parts) mac.update(part);
  return mac.digest('hex');
}

function sameHex(expected: string, given: string | undefined): boolean {
  if (given === undefined || !HEX_SHA256.test(given)) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(given.toLowerCase(), 'hex'));
}

/**
 * Whether `header` (Paymongo-Signature) signs `rawBody` with the webhook's secret. Two forms are
 * accepted, because PayMongo's documentation shows both:
 * - `t=<unix seconds>,te=<hex>,li=<hex>`: HMAC-SHA256 of `<t>.<raw body>`; `te` is compared in
 *   test mode and `li` in live mode, so a test signature never passes for a live account.
 * - a bare hex HMAC-SHA256 of the raw body (the current best-practices page).
 * The timestamp is not used to refuse old events: retries may carry the original one, and each
 * event is processed once anyway (webhook_event). Verify against a real test event before going
 * live (ADR-0005).
 */
export function verifyPayMongoSignature(
  header: string | undefined,
  rawBody: Buffer,
  secret: string,
  mode: GatewayMode,
): boolean {
  if (typeof header !== 'string' || header.length === 0 || header.length > MAX_HEADER_LENGTH) {
    return false;
  }
  const value = header.trim();
  if (HEX_SHA256.test(value)) return sameHex(hmacHex(secret, rawBody), value);
  const parts = new Map<string, string>();
  for (const piece of value.split(',')) {
    const at = piece.indexOf('=');
    if (at <= 0) return false;
    const key = piece.slice(0, at).trim();
    if (parts.has(key)) return false;
    parts.set(key, piece.slice(at + 1).trim());
  }
  const timestamp = parts.get('t');
  if (timestamp === undefined || !/^\d{1,12}$/.test(timestamp)) return false;
  const expected = hmacHex(secret, `${timestamp}.`, rawBody);
  return sameHex(expected, parts.get(mode === 'LIVE' ? 'li' : 'te'));
}

const METHODS: Record<string, GatewayPaymentMethod> = {
  card: 'CARD',
  gcash: 'GCASH',
  paymaya: 'MAYA',
  qrph: 'QRPH',
  dob: 'BANK_TRANSFER',
  dob_ubp: 'BANK_TRANSFER',
  brankas_bdo: 'BANK_TRANSFER',
  brankas_landbank: 'BANK_TRANSFER',
  brankas_metrobank: 'BANK_TRANSFER',
};

// Strict only about what AGOVA uses. A field AGOVA does not need, or a payment entry it cannot
// read, never makes the whole event unreadable: an unreadable event cannot confirm a booking.
const paymentSchema = z.object({
  id: z.string().min(1).max(200),
  attributes: z.object({
    amount: z.int().positive(),
    currency: z.string().length(3),
    status: z.string().max(50),
    paid_at: z.int().positive().nullable().optional().catch(null),
    source: z
      .object({ type: z.string().max(50) })
      .nullable()
      .optional()
      .catch(null),
  }),
});

const eventSchema = z.object({
  data: z.object({
    id: z.string().min(1).max(200),
    attributes: z.object({
      type: z.string().min(1).max(100),
      livemode: z.boolean(),
      data: z.unknown(),
    }),
  }),
});

const checkoutSchema = z.object({
  id: z.string().min(1).max(200),
  attributes: z
    .object({
      status: z.string().max(50).nullable().optional().catch(null),
      payments: z.array(z.unknown()).nullable().optional().catch(null),
    })
    .nullable()
    .optional()
    .catch(null),
});

export const PAYMONGO_CHECKOUT_PAID = 'checkout_session.payment.paid';

/**
 * The event, or null when it does not have PayMongo's event shape (or is a paid-checkout event
 * without its session). For a paid checkout session, `paidCheckout` carries the session id and
 * its first readable paid payment (PayMongo: at most one).
 */
export function parsePayMongoEvent(json: unknown): GatewayEvent | null {
  const parsed = eventSchema.safeParse(json);
  if (!parsed.success) return null;
  const { id, attributes } = parsed.data.data;
  const base = { id, type: attributes.type, livemode: attributes.livemode };
  if (attributes.type !== PAYMONGO_CHECKOUT_PAID) return { ...base, paidCheckout: null };
  // A paid-checkout event must name its checkout session, or it cannot be applied.
  const paidCheckout = readPayMongoCheckout(attributes.data);
  return paidCheckout ? { ...base, paidCheckout } : null;
}

/**
 * A PayMongo checkout session (the `data` of a webhook event, or of GET
 * /v1/checkout_sessions/:id): its id and first readable paid payment; null without an id.
 */
export function readPayMongoCheckout(json: unknown): GatewayCheckout | null {
  const checkout = checkoutSchema.safeParse(json);
  if (!checkout.success) return null;
  const paid = (checkout.data.attributes?.payments ?? [])
    .map((p) => paymentSchema.safeParse(p))
    .flatMap((p) => (p.success ? [p.data] : []))
    .find((p) => p.attributes.status === 'paid');
  const status = checkout.data.attributes?.status;
  return {
    checkoutId: checkout.data.id,
    state: status === 'active' ? 'ACTIVE' : status === 'expired' ? 'EXPIRED' : 'OTHER',
    payment: paid
      ? {
          id: paid.id,
          amount: paid.attributes.amount,
          currency: paid.attributes.currency.toUpperCase(),
          paidAt: paid.attributes.paid_at ? new Date(paid.attributes.paid_at * 1000) : null,
          method: METHODS[paid.attributes.source?.type ?? ''] ?? 'OTHER',
        }
      : null,
  };
}
