// Provider-neutral payment gateway contract (ADR-0005, SAD §12.3). Booking and availability code
// depends on this, never on a provider's API; each adapter translates its provider's details.

export type GatewayMode = 'TEST' | 'LIVE';

/**
 * Why a gateway call failed, without the provider's message (which can quote keys, addresses or
 * guests' details):
 * - INVALID_KEYS: the provider refused the keys (unknown, revoked, or the wrong kind).
 * - REJECTED: the provider refused the request itself; `providerCode` is its machine code.
 * - UNAVAILABLE: no usable answer (network, timeout, provider error, unexpected response).
 */
export type GatewayErrorKind = 'INVALID_KEYS' | 'REJECTED' | 'UNAVAILABLE';

/** Never carries a key, a secret, or the provider's free-text message: callers log it. */
export class GatewayError extends Error {
  constructor(
    public readonly kind: GatewayErrorKind,
    message: string,
    /** HTTP status from the provider, when there was a response. */
    public readonly status?: number,
    /** The provider's machine-readable error code, for example "parameter_invalid". */
    public readonly providerCode?: string,
  ) {
    super(message);
    this.name = 'GatewayError';
  }
}

export interface GatewayKeys {
  publicKey: string;
  secretKey: string;
}

export interface RegisteredWebhook {
  id: string;
  /** Signs the provider's notifications to this webhook. A secret: store it encrypted. */
  secret: string;
}

/** A hosted checkout for one amount (ADR-0005 part 4). */
export interface CheckoutRequest {
  /** Minor units, at least 1. */
  amount: number;
  /** ISO 4217; PayMongo takes PHP only. */
  currency: string;
  /** The line the guest sees, for example "Deposit: Tour A, 12 Dec 08:00". */
  name: string;
  description: string;
  /** The booking reference, shown in the provider's dashboard. */
  referenceNumber: string;
  /** Where the guest returns after paying, or when leaving the checkout. Not proof of payment. */
  successUrl: string;
  cancelUrl: string;
  /** Ids only: they come back in webhooks. */
  metadata: Record<string, string>;
}

export interface CreatedCheckout {
  /** The provider's id (PayMongo: `cs_…`), stored as the payment's provider reference. */
  id: string;
  /** The hosted page the guest pays on. */
  url: string;
}

/** How a gateway payment was made, in AGOVA's terms (the PaymentMethod enum). */
export type GatewayPaymentMethod = 'CARD' | 'GCASH' | 'MAYA' | 'QRPH' | 'BANK_TRANSFER' | 'OTHER';

/** A payment that succeeded on a checkout. */
export interface GatewayPaidPayment {
  id: string;
  amount: number;
  currency: string;
  paidAt: Date | null;
  method: GatewayPaymentMethod;
}

/** A checkout and its paid payment, if any: from a webhook (part 5) or asked for (part 6). */
export interface GatewayCheckout {
  checkoutId: string;
  /**
   * The provider's view of the checkout: ACTIVE can still be paid (or is being paid), EXPIRED
   * cannot; OTHER for anything else, including a missing status.
   */
  state: 'ACTIVE' | 'EXPIRED' | 'OTHER';
  /** The payment that succeeded; null when there is none. */
  payment: GatewayPaidPayment | null;
}

/** A webhook event, after its signature was verified (part 5). */
export interface GatewayEvent {
  /** The provider's event id: each is processed once. */
  id: string;
  type: string;
  livemode: boolean;
  /** Set for a paid checkout; null for other events. */
  paidCheckout: GatewayCheckout | null;
}

/** What AGOVA needs from a gateway account to connect it (part 2). */
export interface PaymentGatewayClient {
  /** Checks the keys with the provider; resolves when they work, else throws GatewayError. */
  verifyKeys(keys: GatewayKeys): Promise<void>;
  /** Registers a webhook for `events` at `url` and returns its id and signing secret. */
  registerWebhook(
    secretKey: string,
    url: string,
    events: readonly string[],
  ): Promise<RegisteredWebhook>;
  /** Ids of the enabled webhooks registered at `url` or at an address under it (`url/...`). */
  listWebhooks(secretKey: string, url: string): Promise<string[]>;
  /** Stops a webhook. An unknown or already disabled one is not an error. */
  disableWebhook(secretKey: string, webhookId: string): Promise<void>;
  /** Opens a hosted checkout (part 4). */
  createCheckout(secretKey: string, request: CheckoutRequest): Promise<CreatedCheckout>;
  /**
   * Closes a checkout so it can no longer be paid. Throws GatewayError REJECTED when the provider
   * refuses: already expired, or paid or being paid (the caller must then check, never assume).
   */
  expireCheckout(secretKey: string, checkoutId: string): Promise<void>;
  /** Reads a checkout: whether it was paid, and how (part 6, before a hold is released). */
  getCheckout(secretKey: string, checkoutId: string): Promise<GatewayCheckout>;
}
