import type { PrismaClient } from '@agova/db';
import { GatewayError, openSecret, type PaymentGatewayClient } from '@agova/payments';
import type { Logger } from 'pino';
import {
  DEPOSIT_UNAVAILABLE_MESSAGE,
  type DepositDraft,
  type GuestCheckout,
} from '../bookings/bookings';
import { toLocal } from '../departures/local-time';
import { DomainError } from '../http';
import { bookingToken } from '../public/bookings';
import type { PublicOrganizationContext } from '../public/catalog';
import { secretKeyContext } from './gateway';

// Guest deposits through the organization's own PayMongo account (ADR-0005 part 4).

export interface OnlinePaymentDeps {
  db: PrismaClient;
  client: PaymentGatewayClient;
  /** From PAYMENT_KEYS_SECRET; null: online payments are off on this server. */
  keysKey: Buffer | null;
  /**
   * Production: live PayMongo keys only (owner decision, 2026-12-07). A test account (connected
   * before, or copied from another server) then takes no deposits: test mode moves no money, so
   * its bookings would be confirmed unpaid.
   */
  liveKeysOnly: boolean;
}

/** The connected accounts that may take guest deposits on this server. */
const usableGateway = (organizationId: string, liveKeysOnly: boolean) => ({
  organizationId,
  ...(liveKeysOnly ? { mode: 'LIVE' as const } : {}),
});

/** PayMongo takes pesos only. */
const GATEWAY_CURRENCY = 'PHP';

export const CHECKOUT_UNAVAILABLE_MESSAGE =
  'Online payment could not be started. Nothing was booked; please try again in a few minutes.';
export const CHECKOUT_REFUSED_MESSAGE =
  'Online payment could not be started for this booking. Please contact the business to book it.';

/**
 * Whether guests can pay deposits online to this organization now: payments are on, it has a
 * connected PayMongo account, and it charges in pesos (ADR-0005 rule 9).
 */
export async function onlinePaymentsOpen(
  { db, keysKey, liveKeysOnly }: Pick<OnlinePaymentDeps, 'db' | 'keysKey' | 'liveKeysOnly'>,
  organization: Pick<PublicOrganizationContext, 'id' | 'currency'>,
): Promise<boolean> {
  if (keysKey === null || organization.currency !== GATEWAY_CURRENCY) return false;
  return (
    (await db.organizationGateway.count({
      where: usableGateway(organization.id, liveKeysOnly),
    })) > 0
  );
}

/** What may be logged about a failure: never a message, which could quote a key. */
function failure(err: unknown) {
  return err instanceof GatewayError
    ? { errorName: err.name, kind: err.kind, status: err.status, providerCode: err.providerCode }
    : { errorName: err instanceof Error ? err.name : typeof err };
}

/**
 * The organization's checkout for guest deposits, or undefined when it cannot take them (the
 * booking is then refused with "contact the business"). The secret key is opened here, per
 * request, and never leaves this closure.
 */
export async function guestCheckout(
  deps: OnlinePaymentDeps,
  organization: PublicOrganizationContext,
  links: {
    webOrigin: string;
    linkKey: Buffer;
    /** The booking page PayMongo returns to: hosted (`/b`) or the widget's (`/embed/b`). */
    returnPath?: '/b' | '/embed/b';
  },
  log: Logger,
): Promise<GuestCheckout | undefined> {
  const { db, client, keysKey, liveKeysOnly } = deps;
  if (keysKey === null || organization.currency !== GATEWAY_CURRENCY) return undefined;
  const gateway = await db.organizationGateway.findFirst({
    where: usableGateway(organization.id, liveKeysOnly),
    select: { secretKeyCiphertext: true },
  });
  if (!gateway) return undefined;
  let secretKey: string;
  try {
    secretKey = openSecret(keysKey, gateway.secretKeyCiphertext, secretKeyContext(organization.id));
  } catch (err) {
    log.error(
      { event: 'gateway.secret_unreadable', organizationId: organization.id, ...failure(err) },
      'Stored PayMongo key could not be read',
    );
    return undefined;
  }

  return {
    provider: 'PAYMONGO',
    async start(draft: DepositDraft) {
      const token = bookingToken(links.linkKey, organization.id, draft.bookingId);
      // The guest comes back to their booking link. Returning proves nothing: only the verified
      // webhook confirms the payment (CLAUDE.md rule 7).
      const back = `${links.webOrigin}${links.returnPath ?? '/b'}/${organization.slug}/bookings/${draft.reference}?t=${token}`;
      const local = toLocal(draft.startsAt, organization.timezone);
      try {
        return await client.createCheckout(secretKey, {
          amount: draft.amount,
          currency: GATEWAY_CURRENCY,
          name: `Deposit: ${draft.serviceName}`.slice(0, 200),
          description:
            `Booking ${draft.reference}, ${local.date} ${local.time} (${organization.name})`.slice(
              0,
              255,
            ),
          referenceNumber: draft.reference,
          // `checkout=done` only changes the words on the page ("confirming" rather than "pay").
          successUrl: `${back}&checkout=done`,
          cancelUrl: back,
          metadata: {
            organizationId: organization.id,
            bookingId: draft.bookingId,
            reference: draft.reference,
          },
        });
      } catch (err) {
        log.warn(
          {
            event: 'checkout.start_failed',
            organizationId: organization.id,
            // PayMongo refuses return links that are not https, as on http://localhost.
            httpsReturn: links.webOrigin.startsWith('https://'),
            ...failure(err),
          },
          'Checkout not started',
        );
        if (!(err instanceof GatewayError)) throw err;
        if (err.kind === 'UNAVAILABLE') {
          throw new DomainError('UNAVAILABLE', CHECKOUT_UNAVAILABLE_MESSAGE);
        }
        // Revoked keys: the owner must connect PayMongo again; guests contact the business.
        if (err.kind === 'INVALID_KEYS') {
          throw new DomainError('CONFLICT', DEPOSIT_UNAVAILABLE_MESSAGE);
        }
        throw new DomainError('CONFLICT', CHECKOUT_REFUSED_MESSAGE);
      }
    },
    async abandon(checkoutId: string) {
      try {
        await client.expireCheckout(secretKey, checkoutId);
      } catch (err) {
        // Its booking was never saved and the guest never saw the page, so it is not paid; part 6
        // does not know it either. Logged for reconciliation.
        log.warn(
          {
            event: 'checkout.abandon_failed',
            organizationId: organization.id,
            checkoutId,
            ...failure(err),
          },
          'Unused checkout not closed',
        );
      }
    },
  };
}
