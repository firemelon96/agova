import {
  gatewayResponseSchema,
  type GatewayResponse,
  type GuestBooking,
  type Payment,
} from '@agova/validation';
import { getJson } from './organizations';

// Online payments in the web app (ADR-0005 part 7). The API decides everything; these read its
// answers and put them in words.

export type GatewayResult =
  | ({ state: 'ok' } & GatewayResponse)
  | { state: 'forbidden' }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

/** The organization's PayMongo account, for its owner (`gateway:manage`). */
export async function getGateway(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GatewayResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/payment-gateway`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 403) return { state: 'forbidden' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = gatewayResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', ...parsed.data } : { state: 'unavailable' };
}

/**
 * For the owner, when the PayMongo account was connected by someone else (after an ownership
 * transfer, deposits still go to the previous owner's account; owner decision, ADR-0005). Null
 * when there is nothing to say.
 */
export function gatewayOwnerNotice(
  answer: Pick<GatewayResponse, 'gateway' | 'connectedByYou'>,
): string | null {
  if (!answer.gateway || answer.connectedByYou) return null;
  const who = answer.gateway.connectedBy?.name ?? 'someone who is no longer in Kumpas';
  return `PayMongo was connected by ${who}, not you. Online deposits go to their PayMongo account until you replace the keys with your own or disconnect.`;
}

/**
 * How an online (gateway) payment attempt stands, for staff. Recorded payments return null:
 * their method and reference say enough.
 */
export function onlinePaymentStatus(
  payment: Pick<Payment, 'provider' | 'status'>,
): { label: string; tone: 'success' | 'warning' | 'secondary' } | null {
  if (payment.provider === 'MANUAL') return null;
  switch (payment.status) {
    case 'SUCCEEDED':
      return { label: 'Paid online', tone: 'success' };
    case 'PENDING':
      return { label: 'Waiting for payment', tone: 'warning' };
    case 'EXPIRED':
      return { label: 'Not paid in time', tone: 'secondary' };
    case 'CANCELLED':
      return { label: 'Not paid: booking cancelled', tone: 'secondary' };
    case 'FAILED':
      return { label: 'Payment failed', tone: 'secondary' };
  }
}

/**
 * Only an https page is ever opened as the place to pay: the address comes from the gateway
 * (through the API, which checks it too), and a `javascript:` one would run in AGOVA's page.
 */
export function safePayUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * What the guest's booking link says about the deposit (ADR-0005). Only the gateway's verified
 * webhook marks a deposit paid; returning from the checkout proves nothing, so a guest back from
 * PayMongo before the webhook sees "confirming".
 */
export type DepositState =
  | { kind: 'none' }
  /** The hold lasts: pay on PayMongo's page before `holdExpiresAt`. */
  | { kind: 'to-pay'; amount: number; payUrl: string; holdExpiresAt: string | null }
  /**
   * Still PENDING and either back from PayMongo or without a page to pay on: just paid and
   * waiting for PayMongo, or the hold ended. `payUrl` is set while the hold lasts, for a guest
   * who came back without finishing.
   */
  | { kind: 'confirming'; amount: number; payUrl: string | null }
  | { kind: 'paid'; amount: number }
  /** Paid, but the booking is cancelled or expired: the business owes it back. */
  | { kind: 'refund-due'; amount: number }
  /** Not paid, and the booking expired: the seats were released. */
  | { kind: 'expired'; amount: number };

/**
 * `returned`: the guest arrived from PayMongo's success page (`checkout=done`). It proves nothing
 * and changes only the words: "confirming" rather than "pay", while the page waits for the
 * webhook.
 */
export function depositState(
  booking: Pick<GuestBooking, 'status' | 'deposit'> & { request?: GuestBooking['request'] },
  returned = false,
): DepositState {
  const deposit = booking.deposit;
  if (!deposit) return { kind: 'none' };
  // A request not approved has no deposit to pay yet, and none was missed (ADR-0004 decision 3).
  if (booking.request && !booking.request.approved && !deposit.paid) return { kind: 'none' };
  const { amount } = deposit;
  const ended = booking.status === 'CANCELLED' || booking.status === 'EXPIRED';
  if (deposit.paid) return ended ? { kind: 'refund-due', amount } : { kind: 'paid', amount };
  if (booking.status === 'EXPIRED') return { kind: 'expired', amount };
  if (booking.status !== 'PENDING') return { kind: 'none' };
  const payUrl = safePayUrl(deposit.payUrl);
  return payUrl && !returned
    ? { kind: 'to-pay', amount, payUrl, holdExpiresAt: deposit.holdExpiresAt }
    : { kind: 'confirming', amount, payUrl };
}
