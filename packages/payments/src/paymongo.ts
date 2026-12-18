import { z } from 'zod';
import {
  GatewayError,
  type CheckoutRequest,
  type CreatedCheckout,
  type GatewayCheckout,
  type GatewayKeys,
  type GatewayMode,
  type PaymentGatewayClient,
  type RegisteredWebhook,
} from './types';
import { readPayMongoCheckout } from './paymongo-webhooks';

// PayMongo adapter (ADR-0005). Plain fetch: no SDK dependency. Calls authenticate with the
// business's secret key as the HTTP Basic username; the key never appears in errors.

export const PAYMONGO_API_URL = 'https://api.paymongo.com';

/** `sk_test_…`/`pk_test_…` or `sk_live_…`/`pk_live_…`; null for anything else. */
export function payMongoKeyMode(key: string): GatewayMode | null {
  const match = /^(?:sk|pk)_(test|live)_/.exec(key);
  if (!match) return null;
  return match[1] === 'live' ? 'LIVE' : 'TEST';
}

export interface PayMongoClientOptions {
  /** Defaults to PAYMONGO_API_URL; tests and the browser check point it at a stand-in. */
  baseUrl?: string;
  /** Injected for tests; defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Per request, in milliseconds. */
  timeoutMs?: number;
}

const webhookSchema = z.object({
  id: z.string().min(1).max(200),
  attributes: z.object({
    secret_key: z.string().min(1).max(500),
    url: z.string(),
    status: z.string(),
  }),
});
const oneWebhookSchema = z.object({ data: webhookSchema });
const webhookListSchema = z.object({ data: z.array(webhookSchema) });
/**
 * How guests may pay on PayMongo's hosted checkout: cards, GCash, Maya and QR Ph. Each needs to
 * be activated on the business's account; verify with test keys before going live (ADR-0005).
 */
export const PAYMONGO_PAYMENT_METHODS = ['card', 'gcash', 'paymaya', 'qrph'] as const;

const checkoutSchema = z.object({
  data: z.object({
    id: z.string().min(1).max(200),
    attributes: z.object({ checkout_url: z.url({ protocol: /^https$/ }).max(2000) }),
  }),
});

const errorBodySchema = z.object({
  errors: z.array(z.object({ code: z.string().max(100) })).min(1),
});

export function createPayMongoClient({
  baseUrl = PAYMONGO_API_URL,
  fetch: fetchImpl = fetch,
  timeoutMs = 10_000,
}: PayMongoClientOptions = {}): PaymentGatewayClient {
  async function call(
    secretKey: string,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
        // PayMongo's API never redirects; following one would send the key elsewhere.
        redirect: 'error',
      });
    } catch {
      throw new GatewayError('UNAVAILABLE', 'PayMongo could not be reached.');
    }
    const json: unknown = await res.json().catch(() => null);
    if (res.status === 401) {
      throw new GatewayError('INVALID_KEYS', 'PayMongo refused the keys.', 401);
    }
    if (res.status >= 400 && res.status < 500) {
      const parsed = errorBodySchema.safeParse(json);
      throw new GatewayError(
        'REJECTED',
        `PayMongo refused the request (${res.status}).`,
        res.status,
        parsed.success ? parsed.data.errors[0]!.code : undefined,
      );
    }
    if (res.status < 200 || res.status >= 300) {
      throw new GatewayError('UNAVAILABLE', `PayMongo answered ${res.status}.`, res.status);
    }
    return { status: res.status, json };
  }

  function parse<T>(schema: z.ZodType<T>, json: unknown): T {
    const parsed = schema.safeParse(json);
    if (!parsed.success)
      throw new GatewayError('UNAVAILABLE', 'PayMongo sent an unexpected answer.');
    return parsed.data;
  }

  return {
    async verifyKeys({ publicKey, secretKey }: GatewayKeys): Promise<void> {
      const mode = payMongoKeyMode(secretKey);
      if (!secretKey.startsWith('sk_') || mode === null) {
        throw new GatewayError('INVALID_KEYS', 'Use a PayMongo secret key (sk_test_ or sk_live_).');
      }
      if (!publicKey.startsWith('pk_') || payMongoKeyMode(publicKey) !== mode) {
        throw new GatewayError(
          'INVALID_KEYS',
          'Use the public key of the same mode as the secret key.',
        );
      }
      // Any authenticated read proves the secret key works; listing webhooks is one.
      await call(secretKey, 'GET', '/v1/webhooks?limit=1');
    },

    async registerWebhook(secretKey, url, events): Promise<RegisteredWebhook> {
      const { json } = await call(secretKey, 'POST', '/v1/webhooks', {
        data: { attributes: { url, events } },
      });
      const { data } = parse(oneWebhookSchema, json);
      return { id: data.id, secret: data.attributes.secret_key };
    },

    async listWebhooks(secretKey, url): Promise<string[]> {
      const { json } = await call(secretKey, 'GET', '/v1/webhooks?limit=100');
      const under = (address: string) => address === url || address.startsWith(`${url}/`);
      return parse(webhookListSchema, json)
        .data.filter((w) => under(w.attributes.url) && w.attributes.status === 'enabled')
        .map((w) => w.id);
    },

    async createCheckout(secretKey, request: CheckoutRequest): Promise<CreatedCheckout> {
      const { json } = await call(secretKey, 'POST', '/v1/checkout_sessions', {
        data: {
          attributes: {
            line_items: [
              {
                amount: request.amount,
                currency: request.currency,
                name: request.name,
                quantity: 1,
              },
            ],
            payment_method_types: PAYMONGO_PAYMENT_METHODS,
            description: request.description,
            reference_number: request.referenceNumber,
            success_url: request.successUrl,
            cancel_url: request.cancelUrl,
            metadata: request.metadata,
            send_email_receipt: false,
            show_description: true,
            show_line_items: true,
          },
        },
      });
      const { data } = parse(checkoutSchema, json);
      return { id: data.id, url: data.attributes.checkout_url };
    },

    async expireCheckout(secretKey, checkoutId): Promise<void> {
      await call(
        secretKey,
        'POST',
        `/v1/checkout_sessions/${encodeURIComponent(checkoutId)}/expire`,
      );
    },

    async getCheckout(secretKey, checkoutId): Promise<GatewayCheckout> {
      const { json } = await call(
        secretKey,
        'GET',
        `/v1/checkout_sessions/${encodeURIComponent(checkoutId)}`,
      );
      const data =
        typeof json === 'object' && json !== null && 'data' in json ? json.data : undefined;
      const checkout = readPayMongoCheckout(data);
      if (!checkout || checkout.checkoutId !== checkoutId) {
        throw new GatewayError('UNAVAILABLE', 'PayMongo sent an unexpected answer.');
      }
      return checkout;
    },

    async disableWebhook(secretKey, webhookId): Promise<void> {
      try {
        await call(secretKey, 'POST', `/v1/webhooks/${encodeURIComponent(webhookId)}/disable`);
      } catch (err) {
        // Already gone or already disabled: the goal is reached.
        if (err instanceof GatewayError && err.kind === 'REJECTED') return;
        throw err;
      }
    },
  };
}
