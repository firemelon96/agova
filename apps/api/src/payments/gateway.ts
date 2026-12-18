import { randomBytes } from 'node:crypto';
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
import type { Tx } from '../bookings/bookings';
import { DomainError } from '../http';
import { RECENT_SIGN_IN_SECONDS } from '../organizations/ownership';
import type { SupportContact } from '../organizations/emails';
import { queueGatewayChangeEmails } from './notify';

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
  /** The web app's origin, for the link in the change emails. */
  webOrigin: string;
  /** AGOVA's support contact, named in the change emails when set. */
  support?: SupportContact;
  /**
   * Called when tidying up after a change fails: an old webhook could not be disabled, or a
   * stored secret could not be read. The change itself stands. Never receives a key.
   */
  onCleanupError?: (step: string, error: unknown) => void;
}

export class GatewayServiceError extends DomainError {}

/** Who changes the account: the owner, as their session shows them. */
export interface GatewayActor {
  id: string;
  name: string;
}

/** A change of the account, as recorded in `gateway_change` (ADR-0005) and emailed. */
export interface GatewayChangeRecord {
  action: 'CONNECTED' | 'REPLACED' | 'DISCONNECTED';
  mode: 'TEST' | 'LIVE';
  secretKeyLast4: string;
  previousSecretKeyLast4: string | null;
  changedByName: string;
  createdAt: Date;
}

const changeSelect = {
  action: true,
  mode: true,
  secretKeyLast4: true,
  previousSecretKeyLast4: true,
  changedByName: true,
  createdAt: true,
} as const;

/** The name as recorded: on one line, within the database's limit. */
const recordedName = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, 100) || 'Unknown';

/**
 * The organization's webhook address. Each connection adds its own random token (see
 * `webhookToken`); without one, the address of connections made before tokens existed. Every
 * address of the organization starts with the tokenless one.
 */
export const webhookUrl = (base: string, organizationId: string, token?: string | null): string =>
  `${base}/api/v1/webhooks/paymongo/${organizationId}${token ? `/${token}` : ''}`;

/** A new connection's webhook token: 24 random bytes, 32 URL-safe characters. */
export const newWebhookToken = (): string => randomBytes(24).toString('base64url');

/** Encryption contexts: a value sealed for one organization or column opens nowhere else. */
export const secretKeyContext = (organizationId: string) => `${organizationId}:secret-key`;
export const webhookSecretContext = (organizationId: string) => `${organizationId}:webhook-secret`;

const NOT_AVAILABLE = 'Online payments are not set up on this Kumpas server yet.';
export const LIVE_KEYS_ONLY_MESSAGE =
  'This Kumpas server takes live PayMongo keys only (pk_live_ and sk_live_). Test keys work on a development server.';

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
  viewerId: string,
): Promise<GatewayResponse> {
  const row = await db.organizationGateway.findUnique({
    where: { organizationId },
    select: gatewaySelect,
  });
  return {
    gateway: row ? toConnectedGateway(row) : null,
    available: keysKey !== null,
    testKeysAllowed: !liveKeysOnly,
    connectedByYou: row?.connectedBy?.id === viewerId,
  };
}

/**
 * Changes of one organization's account, one at a time in this process: a connect lists and
 * disables the organization's other webhooks after saving, so a second connect running alongside
 * (a double submit, two tabs) could switch off the webhook the second one saves (security review,
 * 2026-12-18). The pilot runs one API process (ADR-0008); more would need a lease in the database.
 */
const changing = new Map<string, Promise<unknown>>();

async function oneAtATime<T>(organizationId: string, change: () => Promise<T>): Promise<T> {
  const run = (changing.get(organizationId) ?? Promise.resolve()).then(change, change);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  changing.set(organizationId, settled);
  try {
    return await run;
  } finally {
    if (changing.get(organizationId) === settled) changing.delete(organizationId);
  }
}

/**
 * Connects the account, or replaces the connected one. Needs a recent sign-in (`signedInAt`, see
 * requireRecentSignIn). One change of the organization's account at a time (oneAtATime).
 *
 * Order: check the keys, register the webhook, save; then disable webhooks that no longer apply
 * (the previous account's, and older ones of ours at the same address). If saving fails, the new
 * webhook is disabled again, so a failure leaves the account as it was.
 */
export function connectGateway(
  deps: GatewayDeps,
  organizationId: string,
  actor: GatewayActor,
  input: { publicKey: string; secretKey: string },
  signedInAt: Date,
): ReturnType<typeof connectGatewayNow> {
  return oneAtATime(organizationId, () =>
    connectGatewayNow(deps, organizationId, actor, input, signedInAt),
  );
}

async function connectGatewayNow(
  deps: GatewayDeps,
  organizationId: string,
  actor: GatewayActor,
  input: { publicKey: string; secretKey: string },
  signedInAt: Date,
): Promise<{
  response: GatewayResponse;
  webhookId: string;
  change: GatewayChangeRecord;
  /** The change emails, saved with it: send them after the answer (deliverEmails). */
  emailIds: string[];
}> {
  const { db, client, keysKey, webhookBaseUrl, liveKeysOnly, webOrigin, support, onCleanupError } =
    deps;
  if (keysKey === null) throw new GatewayServiceError('UNAVAILABLE', NOT_AVAILABLE);
  requireRecentSignIn(signedInAt, 'connect');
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

  // A new address for each connection: PayMongo keeps one webhook per address and cannot delete
  // it, so reusing one would keep its signing secret forever (security review, 2026-12-18).
  const webhookToken = newWebhookToken();
  const url = webhookUrl(webhookBaseUrl, organizationId, webhookToken);
  let hook: RegisteredWebhook;
  try {
    hook = await client.registerWebhook(secretKey, url, GATEWAY_WEBHOOK_EVENTS);
  } catch (err) {
    refusal(err, 'webhook');
  }

  const data = {
    provider: 'PAYMONGO' as const,
    mode,
    publicKey,
    secretKeyCiphertext: sealSecret(keysKey, secretKey, secretKeyContext(organizationId)),
    secretKeyLast4: secretKey.slice(-4),
    webhookId: hook.id,
    webhookSecretCiphertext: sealSecret(keysKey, hook.secret, webhookSecretContext(organizationId)),
    webhookToken,
    connectedById: actor.id,
  };
  let row: GatewayRow;
  let previous: { webhookId: string; secretKeyCiphertext: string } | null;
  let change: GatewayChangeRecord;
  let emailIds: string[];
  try {
    // The account and its record together: a change is never saved without its record.
    ({ row, previous, change, emailIds } = await db.$transaction(async (tx) => {
      // One change of the account at a time per organization: the record then always names the
      // account each change replaced (security review, 2026-12-08).
      await lockOrganization(tx, organizationId);
      const before = await tx.organizationGateway.findUnique({
        where: { organizationId },
        select: { webhookId: true, secretKeyCiphertext: true, secretKeyLast4: true },
      });
      const saved = await tx.organizationGateway.upsert({
        where: { organizationId },
        create: { organizationId, ...data },
        update: data,
        select: gatewaySelect,
      });
      const recorded = await tx.gatewayChange.create({
        data: {
          organizationId,
          action: before ? 'REPLACED' : 'CONNECTED',
          provider: 'PAYMONGO',
          mode,
          secretKeyLast4: data.secretKeyLast4,
          previousSecretKeyLast4: before ? before.secretKeyLast4 : null,
          changedById: actor.id,
          changedByName: recordedName(actor.name),
        },
        select: changeSelect,
      });
      // The emails too: a crash or an email outage cannot lose the warning (ADR-0005).
      const queued = await queueGatewayChangeEmails(
        tx,
        webOrigin,
        organizationId,
        recorded,
        support,
      );
      return { row: saved, previous: before, change: recorded, emailIds: queued };
    }));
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
    // Ours from earlier connections and attempts on this account (a save that failed after the
    // webhook was registered, the address without a token), at any of this organization's
    // addresses.
    const current = await db.organizationGateway.findUnique({
      where: { organizationId },
      select: { webhookId: true },
    });
    for (const id of await client.listWebhooks(
      secretKey,
      webhookUrl(webhookBaseUrl, organizationId),
    )) {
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
      connectedByYou: true,
    },
    webhookId: hook.id,
    change,
    emailIds,
  };
}

/**
 * `signedInAt` is when the owner's session was created. Changing the account needs a sign-in
 * within RECENT_SIGN_IN_SECONDS: a stolen older session can neither redirect payments (connect)
 * nor stop them (disconnect; owner decision, ADR-0005).
 */
function requireRecentSignIn(signedInAt: Date, action: 'connect' | 'disconnect'): void {
  if (Date.now() - signedInAt.getTime() > RECENT_SIGN_IN_SECONDS * 1000) {
    throw new GatewayServiceError(
      'REAUTH_REQUIRED',
      `For your security, sign out and sign in again, then ${action} PayMongo.`,
    );
  }
}

/**
 * Disconnects the account: the stored keys are deleted, and the webhook is disabled when it can
 * be (best effort: the keys may be revoked already). Online payments stop at once. Needs a recent
 * sign-in, checked before anything changes. One change of the account at a time (oneAtATime).
 */
export function disconnectGateway(
  deps: GatewayDeps,
  organizationId: string,
  actor: GatewayActor,
  signedInAt: Date,
): ReturnType<typeof disconnectGatewayNow> {
  return oneAtATime(organizationId, () =>
    disconnectGatewayNow(deps, organizationId, actor, signedInAt),
  );
}

async function disconnectGatewayNow(
  { db, client, keysKey, webOrigin, support, onCleanupError }: GatewayDeps,
  organizationId: string,
  actor: GatewayActor,
  signedInAt: Date,
): Promise<
  { disconnected: false } | { disconnected: true; change: GatewayChangeRecord; emailIds: string[] }
> {
  requireRecentSignIn(signedInAt, 'disconnect');
  // The deletion and its record together.
  const result = await db.$transaction(async (tx) => {
    await lockOrganization(tx, organizationId);
    const removed = await tx.organizationGateway
      .delete({
        where: { organizationId },
        select: { webhookId: true, secretKeyCiphertext: true, secretKeyLast4: true, mode: true },
      })
      .catch((err: unknown) => {
        if (isNotFound(err)) return null;
        throw err;
      });
    if (!removed) return null;
    const recorded = await tx.gatewayChange.create({
      data: {
        organizationId,
        action: 'DISCONNECTED',
        provider: 'PAYMONGO',
        mode: removed.mode,
        secretKeyLast4: removed.secretKeyLast4,
        changedById: actor.id,
        changedByName: recordedName(actor.name),
      },
      select: changeSelect,
    });
    const emailIds = await queueGatewayChangeEmails(
      tx,
      webOrigin,
      organizationId,
      recorded,
      support,
    );
    return { removed, change: recorded, emailIds };
  });
  if (!result) return { disconnected: false };
  const { removed: deleted, change, emailIds } = result;
  if (keysKey === null) {
    onCleanupError?.('disable_webhook', new Error('PAYMENT_KEYS_SECRET is not set'));
    return { disconnected: true, change, emailIds };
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
  return { disconnected: true, change, emailIds };
}

/** Serializes changes of one organization's account (row lock until the transaction ends). */
async function lockOrganization(tx: Tx, organizationId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM organization WHERE id = ${organizationId}::uuid FOR UPDATE`;
}

function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2025';
}
