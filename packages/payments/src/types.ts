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
  /** Ids of the enabled webhooks registered at exactly `url`. */
  listWebhooks(secretKey: string, url: string): Promise<string[]>;
  /** Stops a webhook. An unknown or already disabled one is not an error. */
  disableWebhook(secretKey: string, webhookId: string): Promise<void>;
}
