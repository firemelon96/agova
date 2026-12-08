import type { PrismaClient } from '@agova/db';
import {
  GatewayError,
  openSecret,
  payMongoKeyMode,
  sealSecret,
  type PaymentGatewayClient,
  type RegisteredWebhook,
} from '@agova/payments';
import type { ConnectedGateway, GatewayResponse } from '@agova/validation';
import { DomainError } from '../http';
import { RECENT_SIGN_IN_SECONDS } from '../organizations/ownership';

// An organization's own PayMongo account (ADR-0005 part 2, PD-006). The owner pastes its keys;
// AGOVA checks them, registers a webhook on the account, and stores the secret key and the
// webhook's signing secret encrypted (AES-256-GCM under PAYMENT_KEYS_SECRET). Neither ever
// leaves the API again: responses show the last 4 characters of the secret key.

/** The events AGOVA needs from the account; part 5 handles them. */
export const GATEWAY_WEBHOOK_EVENTS = ['checkout_session.payment.paid'] as const;

/** Connections per user per hour: each one calls PayMongo and registers a webhook. */
export const GATEWAY_CONNECTS_PER_HOUR = 10;

export interface GatewayDeps {
  db: PrismaClient;
  client: PaymentGatewayClient;
  /** From PAYMENT_KEYS_SECRET; null when it is not set, and then nothing can be connected. */
  keysKey: Buffer | null;
  /** Public origin PayMongo sends webhooks to (WEBHOOK_BASE_URL). */
  webhookBaseUrl: string;
  /** Production: test keys are refused (owner decision, 2026-12-07; ADR-0005). */
  liveKeysOnly: boolean;
  /**
   * Called when tidying up after a change fails: an old webhook could not be disabled, or a
   * stored secret could not be read. The change itself stands. Never receives a key.
   */
  onCleanupError?: (step: string, error: unknown) => void;
}

export class GatewayServiceError extends DomainError {}

export const webhookUrl = (base: string, organizationId: string): string =>
  `${base}/api/v1/webhooks/paymongo/${organizationId}`;

/** Encryption contexts: a value sealed for one organization or column opens nowhere else. */
export const secretKeyContext = (organizationId: string) => `${organizationId}:secret-key`;
export const webhookSecretContext = (organizationId: string) => `${organizationId}:webhook-secret`;

const NOT_AVAILABLE = 'Online payments are not set up on this AGOVA server yet.';
export const LIVE_KEYS_ONLY_MESSAGE =
  'This AGOVA server takes live PayMongo keys only (pk_live_ and sk_live_). Test keys work on a development server.';

const gatewaySelect = {
  provider: true,
  mode: true,
  publicKey: true,
  secretKeyLast4: true,
  updatedAt: true,
  connectedBy: { select: { id: true, name: true } },
} as const;

interface GatewayRow {
  mode: 'TEST' | 'LIVE';
  publicKey: string;
  secretKeyLast4: string;
  updatedAt: Date;
  connectedBy: { id: string; name: string } | null;
}

function toConnectedGateway(row: GatewayRow): ConnectedGateway {
  return {
    provider: 'PAYMONGO',
    mode: row.mode,
    publicKey: row.publicKey,
    secretKeyLast4: row.secretKeyLast4,
    connectedAt: row.updatedAt.toISOString(),
    connectedBy: row.connectedBy,
  };
}

/** A provider failure, as the owner should read it. Never quotes the provider's message. */
function refusal(err: unknown, step: 'keys' | 'webhook'): never {
  if (!(err instanceof GatewayError)) throw err;
  if (err.kind === 'UNAVAILABLE') {
    throw new GatewayServiceError(
      'UNAVAILABLE',
      'PayMongo could not be reached. Nothing was changed; please try again in a few minutes.',
    );
  }
  if (step === 'keys' || err.kind === 'INVALID_KEYS') {
    throw new GatewayServiceError(
      'BAD_REQUEST',
      'PayMongo did not accept these keys. Copy both again from your PayMongo dashboard (Developers, API keys).',
    );
  }
  const code =
    err.providerCode && /^[a-z0-9_]{1,60}$/.test(err.providerCode) ? err.providerCode : null;
  throw new GatewayServiceError(
    'BAD_REQUEST',
    `PayMongo refused to set up payment notifications for this account${code ? ` (${code})` : ''}. Nothing was changed.`,
  );
}

export async function getGateway(
  { db, keysKey, liveKeysOnly }: Pick<GatewayDeps, 'db' | 'keysKey' | 'liveKeysOnly'>,
  organizationId: string,
): Promise<GatewayResponse> {
  const row = await db.organizationGateway.findUnique({
    where: { organizationId },
    select: gatewaySelect,
  });
  return {
    gateway: row ? toConnectedGateway(row) : null,
    available: keysKey !== null,
    testKeysAllowed: !liveKeysOnly,
  };
}

/**
 * Connects the account, or replaces the connected one. `signedInAt` is when the owner's session
 * was created: a stolen session older than RECENT_SIGN_IN_SECONDS cannot redirect payments.
 *
 * Order: check the keys, register the webhook, save; then disable webhooks that no longer apply
 * (the previous account's, and older ones of ours at the same address). If saving fails, the new
 * webhook is disabled again, so a failure leaves the account as it was.
 */
export async function connectGateway(
  deps: GatewayDeps,
  organizationId: string,
  userId: string,
  input: { publicKey: string; secretKey: string },
  signedInAt: Date,
): Promise<{ response: GatewayResponse; webhookId: string; replaced: boolean }> {
  const { db, client, keysKey, webhookBaseUrl, liveKeysOnly, onCleanupError } = deps;
  if (keysKey === null) throw new GatewayServiceError('UNAVAILABLE', NOT_AVAILABLE);
  if (Date.now() - signedInAt.getTime() > RECENT_SIGN_IN_SECONDS * 1000) {
    throw new GatewayServiceError(
      'REAUTH_REQUIRED',
      'For your security, sign out and sign in again, then connect PayMongo.',
    );
  }
  const publicKey = input.publicKey.trim();
  const secretKey = input.secretKey.trim();
  // The adapter's rule, so the two cannot drift apart; anything not plainly live counts as test.
  const mode: 'TEST' | 'LIVE' = payMongoKeyMode(secretKey) === 'LIVE' ? 'LIVE' : 'TEST';
  // Before PayMongo is asked: nothing is registered on the account.
  if (liveKeysOnly && mode === 'TEST') {
    throw new GatewayServiceError('BAD_REQUEST', LIVE_KEYS_ONLY_MESSAGE);
  }

  try {
    await client.verifyKeys({ publicKey, secretKey });
  } catch (err) {
    refusal(err, 'keys');
  }

  const url = webhookUrl(webhookBaseUrl, organizationId);
  let hook: RegisteredWebhook;
  try {
    hook = await client.registerWebhook(secretKey, url, GATEWAY_WEBHOOK_EVENTS);
  } catch (err) {
    refusal(err, 'webhook');
  }

  const previous = await db.organizationGateway.findUnique({
    where: { organizationId },
    select: { webhookId: true, secretKeyCiphertext: true },
  });

  const data = {
    provider: 'PAYMONGO' as const,
    mode,
    publicKey,
    secretKeyCiphertext: sealSecret(keysKey, secretKey, secretKeyContext(organizationId)),
    secretKeyLast4: secretKey.slice(-4),
    webhookId: hook.id,
    webhookSecretCiphertext: sealSecret(keysKey, hook.secret, webhookSecretContext(organizationId)),
    connectedById: userId,
  };
  let row: GatewayRow;
  try {
    row = await db.organizationGateway.upsert({
      where: { organizationId },
      create: { organizationId, ...data },
      update: data,
      select: gatewaySelect,
    });
  } catch (err) {
    try {
      await client.disableWebhook(secretKey, hook.id);
    } catch (cleanupErr) {
      onCleanupError?.('disable_new_webhook', cleanupErr);
    }
    throw err;
  }

  // Tidy up; the connection already stands. The previous account's webhook would otherwise
  // keep notifying an address that now trusts another signing secret.
  if (previous && previous.webhookId !== hook.id) {
    try {
      const previousKey = openSecret(
        keysKey,
        previous.secretKeyCiphertext,
        secretKeyContext(organizationId),
      );
      await client.disableWebhook(previousKey, previous.webhookId);
    } catch (err) {
      onCleanupError?.('disable_previous_webhook', err);
    }
  }
  try {
    // Ours from earlier attempts on this account (for example a save that failed after the
    // webhook was registered), and anything else pointed at this organization's address.
    const current = await db.organizationGateway.findUnique({
      where: { organizationId },
      select: { webhookId: true },
    });
    for (const id of await client.listWebhooks(secretKey, url)) {
      if (id !== current?.webhookId) await client.disableWebhook(secretKey, id);
    }
  } catch (err) {
    onCleanupError?.('disable_stale_webhooks', err);
  }

  return {
    response: {
      gateway: toConnectedGateway(row),
      available: true,
      testKeysAllowed: !liveKeysOnly,
    },
    webhookId: hook.id,
    replaced: previous !== null,
  };
}

/**
 * Disconnects the account: the stored keys are deleted, and the webhook is disabled when it can
 * be (best effort: the keys may be revoked already). Online payments stop at once.
 */
export async function disconnectGateway(
  { db, client, keysKey, onCleanupError }: GatewayDeps,
  organizationId: string,
): Promise<{ disconnected: boolean }> {
  const deleted = await db.organizationGateway
    .delete({
      where: { organizationId },
      select: { webhookId: true, secretKeyCiphertext: true },
    })
    .catch((err: unknown) => {
      if (isNotFound(err)) return null;
      throw err;
    });
  if (!deleted) return { disconnected: false };
  if (keysKey === null) {
    onCleanupError?.('disable_webhook', new Error('PAYMENT_KEYS_SECRET is not set'));
    return { disconnected: true };
  }
  try {
    const secretKey = openSecret(
      keysKey,
      deleted.secretKeyCiphertext,
      secretKeyContext(organizationId),
    );
    await client.disableWebhook(secretKey, deleted.webhookId);
  } catch (err) {
    onCleanupError?.('disable_webhook', err);
  }
  return { disconnected: true };
}

function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2025';
}
