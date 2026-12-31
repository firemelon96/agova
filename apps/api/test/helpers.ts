import { randomUUID } from 'node:crypto';
import type { SupportContact } from '../src/organizations/emails';
import { Writable } from 'node:stream';
import { createAuth, type GoogleClient } from '@agova/auth';
import { createDbClient, type PrismaClient } from '@agova/db';
import { createMemorySender, type EmailSender } from '@agova/notifications';
import {
  GatewayError,
  paymentKeysKey,
  type CheckoutRequest,
  type GatewayKeys,
  type GatewayPaidPayment,
  type PaymentGatewayClient,
} from '@agova/payments';
import { createApp } from '../src/app';
import type { DomainLookup } from '../src/domains/dns';
import { createLogger } from '../src/logger';
import { createMemoryImageStorage, type ImageStorage } from '../src/media/storage';

export const WEB_ORIGIN = 'http://localhost:3000';
/** Where test photos say they are; memory storage serves nothing. */
export const MEDIA_ORIGIN = 'http://media.test';
export const TEST_SECRET = 'test-only-secret-at-least-32-characters-long';

export const TEST_PAYMENT_KEYS_SECRET = 'test-only-payment-keys-secret-at-least-32-chars';
export const WEBHOOK_BASE = 'https://hooks.agova.test';

let lastClientOctet = 0;

export interface FakeCheckout {
  id: string;
  url: string;
  secretKey: string;
  request: CheckoutRequest;
  /** `paying`: the guest is paying (for example a wallet awaiting approval); not closable. */
  status: 'active' | 'paying' | 'expired' | 'paid';
  payment: GatewayPaidPayment | null;
}

interface FakeWebhook {
  id: string;
  secret: string;
  secretKey: string;
  url: string;
  enabled: boolean;
}

/**
 * A stand-in for PayMongo: accounts are secret keys; webhooks are kept per key. `fail` makes the
 * next calls of one method throw a GatewayError of that kind.
 */
export function fakeGatewayClient() {
  const webhooks: FakeWebhook[] = [];
  const checkouts: FakeCheckout[] = [];
  const revoked = new Set<string>();
  const fail: Partial<Record<keyof PaymentGatewayClient, GatewayError['kind']>> = {};
  let next = 0;
  // Ids unique across test files running at once: provider references are unique in the database.
  const run = randomUUID().slice(0, 8);
  const check = (method: keyof PaymentGatewayClient, secretKey: string) => {
    const kind = fail[method];
    if (kind) throw new GatewayError(kind, `fake ${method} ${kind}`, undefined, 'fake_code');
    if (revoked.has(secretKey)) throw new GatewayError('INVALID_KEYS', 'fake revoked', 401);
  };
  const client: PaymentGatewayClient = {
    async verifyKeys({ secretKey }: GatewayKeys) {
      check('verifyKeys', secretKey);
      await Promise.resolve();
    },
    async registerWebhook(secretKey, url) {
      check('registerWebhook', secretKey);
      await Promise.resolve();
      // As PayMongo: one webhook per URL on an account, disabled ones included.
      if (webhooks.some((w) => w.secretKey === secretKey && w.url === url)) {
        throw new GatewayError('REJECTED', 'fake resource_exists', 400, 'resource_exists');
      }
      next += 1;
      const hook = {
        id: `hook_${next}`,
        secret: `whsk_fake_${next}`,
        secretKey,
        url,
        enabled: true,
      };
      webhooks.push(hook);
      return { id: hook.id, secret: hook.secret };
    },
    async listWebhooks(secretKey, url) {
      check('listWebhooks', secretKey);
      await Promise.resolve();
      return webhooks
        .filter(
          (w) =>
            w.secretKey === secretKey &&
            (w.url === url || w.url.startsWith(`${url}/`)) &&
            w.enabled,
        )
        .map((w) => w.id);
    },
    async disableWebhook(secretKey, webhookId) {
      check('disableWebhook', secretKey);
      const hook = webhooks.find((w) => w.id === webhookId && w.secretKey === secretKey);
      if (hook) hook.enabled = false;
      await Promise.resolve();
    },
    async createCheckout(secretKey, request) {
      check('createCheckout', secretKey);
      await Promise.resolve();
      next += 1;
      const checkout: FakeCheckout = {
        id: `cs_fake_${run}_${next}`,
        url: `https://checkout.paymongo.test/cs_fake_${run}_${next}`,
        secretKey,
        request,
        status: 'active',
        payment: null,
      };
      checkouts.push(checkout);
      return { id: checkout.id, url: checkout.url };
    },
    async expireCheckout(secretKey, checkoutId) {
      check('expireCheckout', secretKey);
      await Promise.resolve();
      const checkout = checkouts.find((c) => c.id === checkoutId && c.secretKey === secretKey);
      // PayMongo refuses to expire a paid or an expired checkout.
      if (!checkout || checkout.status !== 'active') {
        throw new GatewayError('REJECTED', 'fake cannot expire', 400, 'resource_failed_state');
      }
      checkout.status = 'expired';
    },
    async getCheckout(secretKey, checkoutId) {
      check('getCheckout', secretKey);
      await Promise.resolve();
      const checkout = checkouts.find((c) => c.id === checkoutId && c.secretKey === secretKey);
      if (!checkout)
        throw new GatewayError('REJECTED', 'fake not found', 404, 'resource_not_found');
      const state =
        checkout.status === 'expired' ? 'EXPIRED' : checkout.status === 'paid' ? 'OTHER' : 'ACTIVE';
      return { checkoutId, state, payment: checkout.payment };
    },
  };
  /** The guest pays on the hosted page: the checkout's whole amount, by GCash. */
  const pay = (checkoutId: string, payment: Partial<GatewayPaidPayment> = {}) => {
    const checkout = checkouts.find((c) => c.id === checkoutId);
    if (!checkout) throw new Error(`fake: no checkout ${checkoutId}`);
    checkout.status = 'paid';
    checkout.payment = {
      id: `pay_${checkoutId}`,
      amount: checkout.request.amount,
      currency: checkout.request.currency,
      paidAt: new Date(),
      method: 'GCASH',
      ...payment,
    };
  };
  return {
    client,
    checkouts,
    webhooks,
    fail,
    pay,
    startPaying: (checkoutId: string) => {
      const checkout = checkouts.find((c) => c.id === checkoutId);
      if (!checkout) throw new Error(`fake: no checkout ${checkoutId}`);
      checkout.status = 'paying';
    },
    revoke: (secretKey: string) => revoked.add(secretKey),
    enabled: () => webhooks.filter((w) => w.enabled),
  };
}

/**
 * A distinct client IP (documentation range 203.0.113.0/24) for each call. Sent as
 * X-Forwarded-For so tests do not share Better Auth's per-IP rate-limit buckets.
 */
export function nextClientIp(): string {
  lastClientOctet += 1;
  if (lastClientOctet > 254) throw new Error('nextClientIp: out of test addresses');
  return `203.0.113.${lastClientOctet}`;
}

/** A Prisma client that is never queried; unit tests do not touch the database. */
export function unusedDbClient(): PrismaClient {
  return createDbClient('postgresql://unit-tests@127.0.0.1:1/never-connected');
}

/** DNS with nothing in it: tests never ask the real one. */
const noDns: DomainLookup = {
  txt: () => Promise.resolve([]),
  ipv4: () => Promise.resolve([]),
  ipv6: () => Promise.resolve([]),
};

interface BuildAppOptions {
  db?: PrismaClient;
  checkDatabase?: () => Promise<void>;
  /** Defaults to an in-memory sender, returned as `emails`. */
  emailSender?: EmailSender;
  /** Enables Google sign-in with a test client (ADR-0011). */
  google?: GoogleClient;
  /** Defaults to a fresh fake PayMongo, returned as `gateway`. */
  gateway?: ReturnType<typeof fakeGatewayClient>;
  /** False runs without PAYMENT_KEYS_SECRET. */
  paymentsConfigured?: boolean;
  /** True: as in production, live PayMongo keys only. */
  liveKeysOnly?: boolean;
  /** AGOVA's support contact for security emails; none by default. */
  support?: SupportContact;
  /** Where trip photos go: memory by default, returned as `images`; null turns uploads off. */
  imageStorage?: ImageStorage | null;
  contactEmail?: string;
  /** Businesses' own domains: off by default. */
  domains?: { lookup: DomainLookup; targetIp: string | null };
}

/** Builds the app with captured log output, mirroring server.ts wiring. */
export function buildTestApp({
  db = unusedDbClient(),
  checkDatabase,
  emailSender,
  google,
  gateway = fakeGatewayClient(),
  paymentsConfigured = true,
  liveKeysOnly = false,
  support,
  imageStorage = createMemoryImageStorage(MEDIA_ORIGIN),
  contactEmail,
  domains = { lookup: noDns, targetIp: null },
}: BuildAppOptions = {}) {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const emails = createMemorySender();
  const emailErrors: { error: unknown; kind: string }[] = [];
  const sender = emailSender ?? emails;
  const auth = createAuth({
    db,
    secret: TEST_SECRET,
    baseURL: WEB_ORIGIN,
    trustedOrigins: [WEB_ORIGIN],
    emailSender: sender,
    onEmailError: (error, kind) => emailErrors.push({ error, kind }),
    google,
  });
  const app = createApp({
    env: {
      CORS_ALLOWED_ORIGINS: [WEB_ORIGIN],
      BETTER_AUTH_URL: WEB_ORIGIN,
      BETTER_AUTH_SECRET: TEST_SECRET,
      WEBHOOK_BASE_URL: WEBHOOK_BASE,
    },
    logger: createLogger({ LOG_LEVEL: 'info' }, destination),
    auth,
    db,
    emailSender: sender,
    checkDatabase: checkDatabase ?? (() => Promise.resolve()),
    payments: {
      client: gateway.client,
      keysKey: paymentsConfigured ? paymentKeysKey(TEST_PAYMENT_KEYS_SECRET) : null,
      liveKeysOnly,
    },
    ...(support ? { support } : {}),
    contactEmail,
    imageStorage,
    domains,
  });
  return {
    app,
    auth,
    emails,
    emailErrors,
    gateway,
    images: imageStorage,
    logs: () => lines.join(''),
  };
}
