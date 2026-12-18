import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { openSecret, paymentKeysKey } from '@agova/payments';
import { EmailSendError } from '@agova/notifications';
import { errorResponseSchema, gatewayResponseSchema } from '@agova/validation';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RECENT_SIGN_IN_SECONDS } from '../../src/organizations/ownership';
import { createOrganization } from '../../src/organizations/service';
import {
  GATEWAY_CONNECTS_PER_HOUR,
  LIVE_KEYS_ONLY_MESSAGE,
  secretKeyContext,
  webhookSecretContext,
  webhookUrl,
} from '../../src/payments/gateway';
import {
  buildTestApp,
  fakeGatewayClient,
  nextClientIp,
  TEST_PAYMENT_KEYS_SECRET,
  WEB_ORIGIN,
  WEBHOOK_BASE,
} from '../helpers';
import { integrationDb } from './db';

// Connecting an organization's own PayMongo account (ADR-0005 part 2) against real PostgreSQL,
// with a stand-in for PayMongo.
const db = integrationDb();
const built = buildTestApp({
  db,
  support: { name: 'Kumpas Support Test', email: 'support@example.test' },
});
const { app, gateway, logs, emails } = built;
const keysKey = paymentKeysKey(TEST_PAYMENT_KEYS_SECRET);
const tag = randomUUID();
const password = `Pw-${randomUUID()}`;
const userEmails: string[] = [];
const orgIds: string[] = [];
let counter = 0;

interface Person {
  id: string;
  email: string;
  cookie: string;
}
interface Org {
  id: string;
  owner: Person;
  admin: Person;
  staff: Person;
}

/** Fresh keys of one mode; the secret key's end differs each time. */
function keys(mode: 'test' | 'live' = 'test') {
  const id = randomUUID().replace(/-/g, '');
  return { publicKey: `pk_${mode}_P${id}`, secretKey: `sk_${mode}_S${id}` };
}

async function signIn(email: string): Promise<string> {
  const res = await request(app)
    .post('/api/auth/sign-in/email')
    .set('x-forwarded-for', nextClientIp())
    .set('origin', WEB_ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  const cookie = setCookie.find((h) => h.startsWith('better-auth.session_token='));
  if (!cookie) throw new Error('No session cookie');
  return cookie.split(';')[0] ?? '';
}

async function person(prefix: string): Promise<Person> {
  const email = `${prefix}-${++counter}-${tag}@example.test`;
  userEmails.push(email);
  const { id } = await createCredentialUser(built.auth, {
    email,
    password,
    name: `${prefix} person`,
    emailVerified: true,
  });
  return { id, email, cookie: await signIn(email) };
}

async function newOrg(): Promise<Org> {
  const [owner, admin, staff] = await Promise.all([
    person('owner'),
    person('admin'),
    person('staff'),
  ]);
  const { id } = await createOrganization(db, {
    name: `Gateway ${counter} ${tag}`,
    timezone: 'Asia/Manila',
    ownerUserId: owner.id,
  });
  orgIds.push(id);
  await db.membership.createMany({
    data: [
      { organizationId: id, userId: admin.id, role: 'ADMIN' },
      { organizationId: id, userId: staff.id, role: 'STAFF' },
    ],
  });
  return { id, owner, admin, staff };
}

const path = (orgId: string) => `/api/v1/organizations/${orgId}/payment-gateway`;

function put(who: Person, orgId: string, body: unknown, target: Express = app) {
  return request(target)
    .put(path(orgId))
    .set('cookie', who.cookie)
    .set('origin', WEB_ORIGIN)
    .send(body as object);
}
const get = (who: Person, orgId: string, target: Express = app) =>
  request(target).get(path(orgId)).set('cookie', who.cookie);
const del = (who: Person, orgId: string) =>
  request(app).delete(path(orgId)).set('cookie', who.cookie).set('origin', WEB_ORIGIN);

const codeOf = (res: request.Response) => errorResponseSchema.parse(res.body).error.code;

async function makeStale(who: Person) {
  const old = new Date(Date.now() - (RECENT_SIGN_IN_SECONDS + 60) * 1000);
  await db.session.updateMany({ where: { userId: who.id }, data: { createdAt: old } });
}

let org: Org;
let other: Org;

beforeAll(async () => {
  [org, other] = await Promise.all([newOrg(), newOrg()]);
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails.map((e) => e) } } });
  await db.$disconnect();
});

describe('who may manage the gateway', () => {
  it('is the owner only: admins and staff get 403, non-members 404', async () => {
    const k = keys();
    for (const who of [org.admin, org.staff]) {
      expect((await get(who, org.id)).status).toBe(403);
      expect((await put(who, org.id, k)).status).toBe(403);
      expect((await del(who, org.id)).status).toBe(403);
    }
    // The other organization's owner is not a member here.
    expect((await get(other.owner, org.id)).status).toBe(404);
    expect((await put(other.owner, org.id, k)).status).toBe(404);
    expect((await del(other.owner, org.id)).status).toBe(404);
    expect(await db.organizationGateway.count({ where: { organizationId: org.id } })).toBe(0);
    expect(gateway.webhooks.filter((w) => w.secretKey === k.secretKey)).toHaveLength(0);
  });

  it('needs a session and a trusted origin', async () => {
    expect((await request(app).get(path(org.id))).status).toBe(401);
    const res = await request(app)
      .put(path(org.id))
      .set('cookie', org.owner.cookie)
      .set('origin', 'https://evil.example')
      .send(keys());
    expect(res.status).toBe(403);
  });
});

describe('connecting', () => {
  it('starts with nothing connected', async () => {
    const res = await get(org.owner, org.id);
    expect(res.status).toBe(200);
    expect(gatewayResponseSchema.parse(res.body)).toEqual({
      gateway: null,
      available: true,
      testKeysAllowed: true,
      connectedByYou: false,
    });
  });

  it('checks the keys, registers the webhook and stores both secrets encrypted', async () => {
    const k = keys();
    const res = await put(org.owner, org.id, { ...k, secretKey: `  ${k.secretKey} ` });
    expect(res.status).toBe(200);
    const body = gatewayResponseSchema.parse(res.body);
    expect(body.gateway).toMatchObject({
      provider: 'PAYMONGO',
      mode: 'TEST',
      publicKey: k.publicKey,
      secretKeyLast4: k.secretKey.slice(-4),
      connectedBy: { id: org.owner.id },
    });
    expect(JSON.stringify(res.body)).not.toContain(k.secretKey);

    const hooks = gateway.webhooks.filter((w) => w.secretKey === k.secretKey);
    expect(hooks).toHaveLength(1);
    // The connection's own address: the organization, then a random token.
    expect(hooks[0]!.url).toMatch(
      new RegExp(
        `^https://hooks\\.agova\\.test/api/v1/webhooks/paymongo/${org.id}/[A-Za-z0-9_-]{32}$`,
      ),
    );

    const row = await db.organizationGateway.findUniqueOrThrow({
      where: { organizationId: org.id },
    });
    expect(row.secretKeyCiphertext).not.toContain(k.secretKey);
    expect(row.webhookSecretCiphertext).not.toContain(hooks[0]!.secret);
    expect(openSecret(keysKey, row.secretKeyCiphertext, secretKeyContext(org.id))).toBe(
      k.secretKey,
    );
    expect(openSecret(keysKey, row.webhookSecretCiphertext, webhookSecretContext(org.id))).toBe(
      hooks[0]!.secret,
    );
    expect(row.webhookId).toBe(hooks[0]!.id);
    expect(hooks[0]!.url).toBe(webhookUrl(WEBHOOK_BASE, org.id, row.webhookToken));
    // Sealed for this organization: it does not open as another's.
    expect(() =>
      openSecret(keysKey, row.secretKeyCiphertext, secretKeyContext(other.id)),
    ).toThrow();

    expect(gatewayResponseSchema.parse((await get(org.owner, org.id)).body).gateway).toEqual(
      body.gateway,
    );
    // The other organization sees nothing.
    expect(gatewayResponseSchema.parse((await get(other.owner, other.id)).body).gateway).toBeNull();
  });

  it('replaces the account and disables the previous webhook', async () => {
    const first = keys();
    const second = keys('live');
    expect((await put(org.owner, org.id, first)).status).toBe(200);
    const res = await put(org.owner, org.id, second);
    expect(res.status).toBe(200);
    expect(gatewayResponseSchema.parse(res.body).gateway?.mode).toBe('LIVE');
    const enabledAtUrl = gateway
      .enabled()
      .filter((w) => w.url.startsWith(webhookUrl(WEBHOOK_BASE, org.id)));
    expect(enabledAtUrl.map((w) => w.secretKey)).toEqual([second.secretKey]);
    expect(await db.organizationGateway.count({ where: { organizationId: org.id } })).toBe(1);
  });

  it('disables leftover webhooks of ours on the same account', async () => {
    const k = keys();
    // A webhook from before tokens (or an attempt never saved), at the address without one.
    await gateway.client.registerWebhook(k.secretKey, webhookUrl(WEBHOOK_BASE, org.id), ['x']);
    expect((await put(org.owner, org.id, k)).status).toBe(200);
    const row = await db.organizationGateway.findUniqueOrThrow({
      where: { organizationId: org.id },
    });
    expect(
      gateway
        .enabled()
        .filter((w) => w.secretKey === k.secretKey)
        .map((w) => w.id),
    ).toEqual([row.webhookId]);
  });

  it('refuses malformed, mismatched and extra fields before calling PayMongo', async () => {
    const k = keys();
    const before = gateway.webhooks.length;
    for (const body of [
      {},
      { publicKey: k.publicKey },
      { publicKey: k.secretKey, secretKey: k.secretKey },
      { publicKey: k.publicKey, secretKey: 'rk_test_abcdefghijkl' },
      { publicKey: keys('live').publicKey, secretKey: k.secretKey },
      { ...k, mode: 'LIVE' },
    ]) {
      const res = await put(org.owner, org.id, body);
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain(k.secretKey);
    }
    expect(gateway.webhooks.length).toBe(before);
  });

  it('answers 400 for keys PayMongo refuses and 503 when it is down, saving nothing', async () => {
    const fresh = await newOrg();
    const k = keys();
    gateway.revoke(k.secretKey);
    const refused = await put(fresh.owner, fresh.id, k);
    expect(refused.status).toBe(400);
    expect(codeOf(refused)).toBe('BAD_REQUEST');

    gateway.fail.verifyKeys = 'UNAVAILABLE';
    try {
      const down = await put(fresh.owner, fresh.id, keys());
      expect(down.status).toBe(503);
      expect(codeOf(down)).toBe('UNAVAILABLE');
    } finally {
      delete gateway.fail.verifyKeys;
    }

    gateway.fail.registerWebhook = 'REJECTED';
    try {
      const rejected = await put(fresh.owner, fresh.id, keys());
      expect(rejected.status).toBe(400);
      expect(errorResponseSchema.parse(rejected.body).error.message).toContain('(fake_code)');
    } finally {
      delete gateway.fail.registerWebhook;
    }
    expect(await db.organizationGateway.count({ where: { organizationId: fresh.id } })).toBe(0);
  });

  it('keeps the connection when tidying up fails afterwards', async () => {
    const fresh = await newOrg();
    gateway.fail.listWebhooks = 'UNAVAILABLE';
    try {
      expect((await put(fresh.owner, fresh.id, keys())).status).toBe(200);
    } finally {
      delete gateway.fail.listWebhooks;
    }
    expect(await db.organizationGateway.count({ where: { organizationId: fresh.id } })).toBe(1);
    expect(logs()).toContain('"event":"gateway.cleanup_failed"');
  });

  it('needs a recent sign-in to connect', async () => {
    const fresh = await newOrg();
    await makeStale(fresh.owner);
    const k = keys();
    const res = await put(fresh.owner, fresh.id, k);
    expect(res.status).toBe(403);
    expect(codeOf(res)).toBe('REAUTH_REQUIRED');
    expect(gateway.webhooks.filter((w) => w.secretKey === k.secretKey)).toHaveLength(0);
    // Reading the settings does not need one.
    expect((await get(fresh.owner, fresh.id)).status).toBe(200);
  });

  it('never logs a key or a webhook secret', () => {
    const output = logs();
    expect(output).toContain('"event":"gateway.connected"');
    expect(output).not.toMatch(/sk_(test|live)_S/);
    expect(output).not.toContain('whsk_');
    expect(output).not.toContain('v1.');
  });
});

describe('after an ownership transfer (owner decision, 2026-12-07)', () => {
  it("tells the new owner the account is the previous owner's, until they connect their own", async () => {
    const o = await newOrg();
    expect((await put(o.owner, o.id, keys())).status).toBe(200);
    const mine = gatewayResponseSchema.parse((await get(o.owner, o.id)).body);
    expect(mine.connectedByYou).toBe(true);

    // The admin becomes the owner (the owner becomes an admin), as a transfer does.
    await db.membership.update({
      where: { organizationId_userId: { organizationId: o.id, userId: o.owner.id } },
      data: { role: 'ADMIN' },
    });
    await db.membership.update({
      where: { organizationId_userId: { organizationId: o.id, userId: o.admin.id } },
      data: { role: 'OWNER' },
    });
    const theirs = gatewayResponseSchema.parse((await get(o.admin, o.id)).body);
    expect(theirs.connectedByYou).toBe(false);
    expect(theirs.gateway?.connectedBy).toEqual({ id: o.owner.id, name: 'owner person' });
    // The former owner can no longer see or change it.
    expect((await get(o.owner, o.id)).status).toBe(403);

    const replaced = await put(o.admin, o.id, keys());
    expect(gatewayResponseSchema.parse(replaced.body).connectedByYou).toBe(true);
    expect(gatewayResponseSchema.parse((await get(o.admin, o.id)).body).connectedByYou).toBe(true);
  });
});

describe('disconnecting', () => {
  it('deletes the keys and disables the webhook; a second time is fine', async () => {
    const fresh = await newOrg();
    const k = keys();
    expect((await put(fresh.owner, fresh.id, k)).status).toBe(200);
    expect((await del(fresh.owner, fresh.id)).status).toBe(204);
    expect(await db.organizationGateway.count({ where: { organizationId: fresh.id } })).toBe(0);
    expect(gateway.enabled().filter((w) => w.secretKey === k.secretKey)).toHaveLength(0);
    expect((await del(fresh.owner, fresh.id)).status).toBe(204);
    expect(gatewayResponseSchema.parse((await get(fresh.owner, fresh.id)).body).gateway).toBeNull();
  });

  it('connects again after a disconnect, on a new address with a new webhook and secret', async () => {
    const fresh = await newOrg();
    const k = keys();
    expect((await put(fresh.owner, fresh.id, k)).status).toBe(200);
    const first = await db.organizationGateway.findUniqueOrThrow({
      where: { organizationId: fresh.id },
    });
    expect((await del(fresh.owner, fresh.id)).status).toBe(204);

    // PayMongo keeps the disabled webhook at the first address; the second does not clash with it.
    expect((await put(fresh.owner, fresh.id, k)).status).toBe(200);
    const row = await db.organizationGateway.findUniqueOrThrow({
      where: { organizationId: fresh.id },
    });
    expect(row.webhookToken).not.toBe(first.webhookToken);
    expect(row.webhookId).not.toBe(first.webhookId);
    const ours = gateway.webhooks.filter((w) => w.secretKey === k.secretKey);
    expect(ours.map((w) => [w.id, w.enabled])).toEqual([
      [first.webhookId, false],
      [row.webhookId, true],
    ]);
    expect(new Set(ours.map((w) => w.secret)).size).toBe(2);
  });

  it('gives the same keys entered again a new webhook and secret, and switches the old one off', async () => {
    const fresh = await newOrg();
    const k = keys();
    expect((await put(fresh.owner, fresh.id, k)).status).toBe(200);
    const first = await db.organizationGateway.findUniqueOrThrow({
      where: { organizationId: fresh.id },
    });
    expect((await put(fresh.owner, fresh.id, k)).status).toBe(200);
    const row = await db.organizationGateway.findUniqueOrThrow({
      where: { organizationId: fresh.id },
    });
    expect(row.webhookId).not.toBe(first.webhookId);
    expect(
      gateway.webhooks.filter((w) => w.secretKey === k.secretKey && w.enabled).map((w) => w.id),
    ).toEqual([row.webhookId]);
  });

  it('takes two connects at once one after the other: only the saved webhook stays on', async () => {
    const fresh = await newOrg();
    const k = keys();
    const results = await Promise.all([
      put(fresh.owner, fresh.id, k),
      put(fresh.owner, fresh.id, k),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const row = await db.organizationGateway.findUniqueOrThrow({
      where: { organizationId: fresh.id },
    });
    expect(
      gateway.webhooks.filter((w) => w.secretKey === k.secretKey && w.enabled).map((w) => w.id),
    ).toEqual([row.webhookId]);
  });

  it('still disconnects when the keys were revoked at PayMongo', async () => {
    const fresh = await newOrg();
    const k = keys();
    expect((await put(fresh.owner, fresh.id, k)).status).toBe(200);
    gateway.revoke(k.secretKey);
    expect((await del(fresh.owner, fresh.id)).status).toBe(204);
    expect(await db.organizationGateway.count({ where: { organizationId: fresh.id } })).toBe(0);
  });

  it('needs a recent sign-in, and changes nothing without one (owner decision, 2026-12-08)', async () => {
    const fresh = await newOrg();
    const k = keys();
    expect((await put(fresh.owner, fresh.id, k)).status).toBe(200);
    await makeStale(fresh.owner);
    const res = await del(fresh.owner, fresh.id);
    expect(res.status).toBe(403);
    expect(codeOf(res)).toBe('REAUTH_REQUIRED');
    expect(errorResponseSchema.parse(res.body).error.message).toMatch(/then disconnect PayMongo/);
    // Still connected, its webhook still on, and no record of a disconnect.
    expect(await db.organizationGateway.count({ where: { organizationId: fresh.id } })).toBe(1);
    expect(gateway.enabled().filter((w) => w.secretKey === k.secretKey)).toHaveLength(1);
    expect(
      await db.gatewayChange.count({ where: { organizationId: fresh.id, action: 'DISCONNECTED' } }),
    ).toBe(0);
  });
});

describe('a record and an email for each change (owner decision, 2026-12-07)', () => {
  const changesOf = (orgId: string) =>
    db.gatewayChange.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'asc' } });
  const mailTo = (who: Person) => emails.sent.filter((m) => m.to === who.email);

  it('records connect, replace and disconnect, and emails the owner and verified admins only', async () => {
    const o = await newOrg();
    // An admin who has not verified their address (for example an invitation not yet accepted).
    const unverified = await person('unverified');
    await db.user.update({ where: { id: unverified.id }, data: { emailVerified: false } });
    await db.membership.create({
      data: { organizationId: o.id, userId: unverified.id, role: 'ADMIN' },
    });

    const first = keys();
    expect((await put(o.owner, o.id, first)).status).toBe(200);
    const second = keys('live');
    expect((await put(o.owner, o.id, second)).status).toBe(200);
    expect((await del(o.owner, o.id)).status).toBe(204);
    // Nothing connected: no change, no record, no email.
    expect((await del(o.owner, o.id)).status).toBe(204);

    const changes = await changesOf(o.id);
    expect(
      changes.map((c) => [c.action, c.mode, c.secretKeyLast4, c.previousSecretKeyLast4]),
    ).toEqual([
      ['CONNECTED', 'TEST', first.secretKey.slice(-4), null],
      ['REPLACED', 'LIVE', second.secretKey.slice(-4), first.secretKey.slice(-4)],
      ['DISCONNECTED', 'LIVE', second.secretKey.slice(-4), null],
    ]);
    expect(new Set(changes.map((c) => c.changedById))).toEqual(new Set([o.owner.id]));
    expect(changes.every((c) => c.changedByName === 'owner person')).toBe(true);

    await expect.poll(() => mailTo(o.owner).length).toBe(3);
    await expect.poll(() => mailTo(o.admin).length).toBe(3);
    expect(mailTo(o.staff)).toHaveLength(0);
    expect(mailTo(unverified)).toHaveLength(0);

    const [connected, replaced, disconnected] = mailTo(o.admin);
    expect(connected!.subject).toMatch(/^PayMongo connected to Gateway \d+ /);
    expect(connected!.text).toContain(`ends in ${first.secretKey.slice(-4)} (test mode)`);
    expect(connected!.text).toContain('owner person connected');
    expect(connected!.text).toContain(`/o/${o.id}/payments`);
    expect(replaced!.subject).toMatch(/^PayMongo account changed for /);
    expect(replaced!.text).toContain(`ends in ${second.secretKey.slice(-4)} (live)`);
    expect(replaced!.text).toContain(
      `before, the secret key ended in ${first.secretKey.slice(-4)}`,
    );
    expect(disconnected!.subject).toMatch(/^PayMongo disconnected from /);
    // AGOVA's support contact, from the settings (owner decision, 2026-12-08).
    for (const m of [connected!, replaced!, disconnected!]) {
      expect(m.text).toContain(
        'contact Kumpas support: Kumpas Support Test (support@example.test).',
      );
    }
    // Never a key: only its last 4 characters.
    for (const m of [...mailTo(o.owner), ...mailTo(o.admin)]) {
      for (const k of [first, second]) {
        expect(m.text).not.toContain(k.secretKey);
        expect(m.text).not.toContain(k.publicKey);
      }
    }
  });

  it('records simultaneous changes one after another, each naming the account it replaced', async () => {
    const o = await newOrg();
    const [a, b] = [keys(), keys()];
    const results = await Promise.all([put(o.owner, o.id, a), put(o.owner, o.id, b)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const changes = await changesOf(o.id);
    expect(changes.map((c) => c.action)).toEqual(['CONNECTED', 'REPLACED']);
    expect(changes[1]!.previousSecretKeyLast4).toBe(changes[0]!.secretKeyLast4);
    const stored = await db.organizationGateway.findUniqueOrThrow({
      where: { organizationId: o.id },
    });
    expect(stored.secretKeyLast4).toBe(changes[1]!.secretKeyLast4);
    // Only the account that stands keeps an enabled webhook.
    const enabled = gateway.webhooks.filter(
      (w) => w.enabled && [a.secretKey, b.secretKey].includes(w.secretKey),
    );
    expect(enabled.map((w) => w.id)).toEqual([stored.webhookId]);
  });

  it('logs an error when no owner or admin has a verified address to warn', async () => {
    const o = await newOrg();
    await db.user.updateMany({
      where: { id: { in: [o.owner.id, o.admin.id] } },
      data: { emailVerified: false },
    });
    expect((await put(o.owner, o.id, keys())).status).toBe(200);
    await expect
      .poll(() =>
        logs()
          .split('\n')
          .some((l) => l.includes(o.id) && l.includes('"error":"no recipients"')),
      )
      .toBe(true);
  });

  it('records and emails nothing when the connection fails', async () => {
    const o = await newOrg();
    const sentBefore = emails.sent.length;
    gateway.fail.verifyKeys = 'INVALID_KEYS';
    try {
      expect((await put(o.owner, o.id, keys())).status).toBe(400);
    } finally {
      delete gateway.fail.verifyKeys;
    }
    expect(await changesOf(o.id)).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(emails.sent.length).toBe(sentBefore);
  });

  it('saves no change without its record: the account and the record go together', async () => {
    const noRecords = db.$extends({
      query: {
        gatewayChange: {
          create() {
            return Promise.reject(new Error('record refused'));
          },
        },
      },
    }) as unknown as typeof db;
    const broken = buildTestApp({ db: noRecords, gateway });
    const o = await newOrg();
    const k = keys();
    expect((await put(o.owner, o.id, k, broken.app)).status).toBe(500);
    expect(await db.organizationGateway.count({ where: { organizationId: o.id } })).toBe(0);
    // The webhook registered for it is disabled again.
    expect(gateway.webhooks.filter((w) => w.secretKey === k.secretKey && w.enabled)).toHaveLength(
      0,
    );

    expect((await put(o.owner, o.id, k)).status).toBe(200);
    const del500 = await request(broken.app)
      .delete(path(o.id))
      .set('cookie', o.owner.cookie)
      .set('origin', WEB_ORIGIN);
    expect(del500.status).toBe(500);
    expect(await db.organizationGateway.count({ where: { organizationId: o.id } })).toBe(1);
  });

  it('leaves the standing connection and its webhook as they were when saving the same keys again fails', async () => {
    const noRecords = db.$extends({
      query: {
        gatewayChange: {
          create() {
            return Promise.reject(new Error('record refused'));
          },
        },
      },
    }) as unknown as typeof db;
    const broken = buildTestApp({ db: noRecords, gateway });
    const o = await newOrg();
    const k = keys();
    expect((await put(o.owner, o.id, k)).status).toBe(200);
    const row = await db.organizationGateway.findUniqueOrThrow({ where: { organizationId: o.id } });

    expect((await put(o.owner, o.id, k, broken.app)).status).toBe(500);
    expect(gateway.webhooks.find((w) => w.id === row.webhookId)?.enabled).toBe(true);
    expect(
      (await db.organizationGateway.findUniqueOrThrow({ where: { organizationId: o.id } }))
        .webhookId,
    ).toBe(row.webhookId);
  });

  it('keeps the change and its record when the email cannot be sent', async () => {
    const failing = buildTestApp({
      db,
      gateway,
      emailSender: { send: () => Promise.reject(new EmailSendError('Provider down', 503)) },
    });
    const o = await newOrg();
    expect((await put(o.owner, o.id, keys(), failing.app)).status).toBe(200);
    expect(await db.organizationGateway.count({ where: { organizationId: o.id } })).toBe(1);
    expect((await changesOf(o.id)).map((c) => c.action)).toEqual(['CONNECTED']);
    await expect.poll(() => failing.logs()).toContain('"event":"email.retry_scheduled"');
    // Saved for the outbox to retry: one per verified owner and admin, none sent.
    const saved = await db.emailOutbox.findMany({ where: { organizationId: o.id } });
    expect(saved.length).toBeGreaterThan(0);
    for (const row of saved) {
      expect(row).toMatchObject({ kind: 'GATEWAY_CHANGE', status: 'PENDING', attempts: 1 });
      expect(row.lastError).toBe('Provider down');
      expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    }
  });
});

describe('server settings and limits', () => {
  it('reports unavailable and refuses to connect without PAYMENT_KEYS_SECRET', async () => {
    const off = buildTestApp({ db, paymentsConfigured: false });
    const fresh = await newOrg();
    const res = await get(fresh.owner, fresh.id, off.app);
    expect(gatewayResponseSchema.parse(res.body)).toEqual({
      gateway: null,
      available: false,
      testKeysAllowed: true,
      connectedByYou: false,
    });
    const k = keys();
    const refused = await put(fresh.owner, fresh.id, k, off.app);
    expect(refused.status).toBe(503);
    expect(codeOf(refused)).toBe('UNAVAILABLE');
    expect(off.gateway.webhooks).toHaveLength(0);
  });

  it('takes live keys only in production, refusing test keys before calling PayMongo', async () => {
    const live = buildTestApp({ db, liveKeysOnly: true });
    const fresh = await newOrg();
    const shown = gatewayResponseSchema.parse((await get(fresh.owner, fresh.id, live.app)).body);
    expect(shown.testKeysAllowed).toBe(false);
    const refused = await put(fresh.owner, fresh.id, keys('test'), live.app);
    expect(refused.status).toBe(400);
    expect(errorResponseSchema.parse(refused.body).error.message).toBe(LIVE_KEYS_ONLY_MESSAGE);
    expect(live.gateway.webhooks).toHaveLength(0);
    expect(await db.organizationGateway.count({ where: { organizationId: fresh.id } })).toBe(0);
    const accepted = await put(fresh.owner, fresh.id, keys('live'), live.app);
    expect(accepted.status).toBe(200);
    expect(gatewayResponseSchema.parse(accepted.body).gateway?.mode).toBe('LIVE');
  });

  it(`limits connections to ${GATEWAY_CONNECTS_PER_HOUR} per user per hour`, async () => {
    const limited = buildTestApp({ db, gateway: fakeGatewayClient() });
    const fresh = await newOrg();
    for (let i = 0; i < GATEWAY_CONNECTS_PER_HOUR; i += 1) {
      expect((await put(fresh.owner, fresh.id, keys(), limited.app)).status).toBe(200);
    }
    const res = await put(fresh.owner, fresh.id, keys(), limited.app);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    // Another owner is not affected.
    expect((await put(other.owner, other.id, keys(), limited.app)).status).toBe(200);
  });
});
