import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  createMemorySender,
  EmailSendError,
  type EmailMessage,
  type EmailSender,
  type SendOptions,
} from '@agova/notifications';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  CLAIM_LEASE_MS,
  deliverEmails,
  isPermanentFailure,
  OUTBOX_RETRY_WINDOW_MS,
  queueEmails,
  retryDelayMs,
  runOutbox,
  type OutboxDeps,
} from '../../src/outbox/outbox';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp } from '../helpers';
import { integrationDb } from './db';

// The security email outbox (owner decision, 2026-12-08; ADR-0005) against real PostgreSQL.
const db = integrationDb();
const { auth } = buildTestApp({ db });
const tag = randomUUID();
const ownerEmail = `outbox-owner-${tag}@example.test`;
let orgId: string;

const lines: string[] = [];
const log = pino({ level: 'debug' }, { write: (line: string) => void lines.push(line) });
const logs = () => lines.join('');

beforeAll(async () => {
  const { id } = await createCredentialUser(auth, {
    email: ownerEmail,
    password: `Pw-${randomUUID()}`,
    name: 'Outbox Owner',
    emailVerified: true,
  });
  orgId = (
    await createOrganization(db, { name: `Outbox ${tag}`, timezone: 'UTC', ownerUserId: id })
  ).id;
});

// Each test starts with no emails of its own left over.
afterEach(async () => {
  await db.emailOutbox.deleteMany({ where: { organizationId: orgId } });
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: orgId } });
  await db.user.deleteMany({ where: { email: ownerEmail } });
  await db.$disconnect();
});

const message = (n: number): EmailMessage => ({
  to: `warned-${n}-${tag}@example.test`,
  subject: `Warning ${n}`,
  text: `Body ${n} secret-body-${tag}`,
});

async function save(
  messages: EmailMessage[],
  fields: { createdAt?: Date; nextAttemptAt?: Date } = {},
): Promise<string[]> {
  const ids = await db.$transaction((tx) => queueEmails(tx, orgId, 'GATEWAY_CHANGE', messages));
  if (fields.createdAt || fields.nextAttemptAt) {
    await db.emailOutbox.updateMany({ where: { id: { in: ids } }, data: fields });
  }
  return ids;
}

const rowOf = (id: string) => db.emailOutbox.findUniqueOrThrow({ where: { id } });

/** A sender that fails with `status` (no status: a network error) until told otherwise. */
function failingSender(status?: number) {
  const calls: (EmailMessage & SendOptions)[] = [];
  const sender: EmailSender = {
    send(m, options = {}) {
      calls.push({ ...m, ...options });
      return Promise.reject(new EmailSendError('Provider down', status));
    },
  };
  return { sender, calls };
}

function depsAt(sender: EmailSender, at = new Date()): OutboxDeps {
  return { db, sender, log, now: () => at, organizationIds: [orgId] };
}

describe('the retry schedule', () => {
  it('waits 1, 5, 15 and 30 minutes, then an hour each time', () => {
    expect([1, 2, 3, 4, 5, 9].map((n) => retryDelayMs(n) / 60_000)).toEqual([1, 5, 15, 30, 60, 60]);
  });

  it('gives up at once only on requests Resend refuses every time (400, 422)', () => {
    expect(isPermanentFailure(new EmailSendError('x', 400))).toBe(true);
    expect(isPermanentFailure(new EmailSendError('x', 422))).toBe(true);
    for (const status of [401, 403, 409, 429, 500, 503, undefined]) {
      expect(isPermanentFailure(new EmailSendError('x', status))).toBe(false);
    }
  });
});

describe('saving with the change', () => {
  it('saves nothing when the transaction rolls back', async () => {
    const before = await db.emailOutbox.count({ where: { organizationId: orgId } });
    await expect(
      db.$transaction(async (tx) => {
        await queueEmails(tx, orgId, 'ADMIN_CHANGE', [message(0)]);
        throw new Error('the change failed');
      }),
    ).rejects.toThrow('the change failed');
    expect(await db.emailOutbox.count({ where: { organizationId: orgId } })).toBe(before);
  });
});

describe('sending', () => {
  it('sends at once with the row id as the idempotency key, and only once', async () => {
    const sender = createMemorySender();
    const [id] = await save([message(1)]);
    await deliverEmails(depsAt(sender), [id!]);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]).toMatchObject({
      to: message(1).to,
      subject: 'Warning 1',
      text: message(1).text,
      idempotencyKey: id,
    });
    expect(await rowOf(id!)).toMatchObject({ status: 'SENT', attempts: 1, lastError: null });
    // Already sent: neither the fast path nor the loop sends it again.
    await deliverEmails(depsAt(sender), [id!]);
    await runOutbox(depsAt(sender, new Date(Date.now() + 60 * 60_000)));
    expect(sender.sent).toHaveLength(1);
  });

  it('retries a failed email after the wait, with the same key', async () => {
    const down = failingSender(503);
    const [id] = await save([message(2)]);
    const start = new Date();
    await deliverEmails(depsAt(down.sender, start), [id!]);
    const failed = await rowOf(id!);
    expect(failed).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'Provider down' });
    expect(failed.nextAttemptAt.getTime()).toBe(start.getTime() + 60_000);
    expect(logs()).toContain('"event":"email.retry_scheduled"');

    // Not yet due.
    const up = createMemorySender();
    await runOutbox(depsAt(up, new Date(start.getTime() + 59_000)));
    expect(up.sent).toHaveLength(0);
    // Due: sent, with the same key.
    const report = await runOutbox(depsAt(up, new Date(start.getTime() + 61_000)));
    expect(report.sent).toBe(1);
    expect(up.sent[0]?.idempotencyKey).toBe(id);
    expect(down.calls[0]?.idempotencyKey).toBe(id);
    expect(await rowOf(id!)).toMatchObject({ status: 'SENT', attempts: 2, lastError: null });
  });

  it('gives up after 24 hours and logs an error', async () => {
    const down = failingSender(); // a network error
    const [id] = await save([message(3)], {
      createdAt: new Date(Date.now() - OUTBOX_RETRY_WINDOW_MS + 30_000),
    });
    const now = new Date(Date.now() + 1000);
    const report = await runOutbox(depsAt(down.sender, now));
    expect(report.failed).toBe(1);
    const row = await rowOf(id!);
    expect(row.status).toBe('FAILED');
    expect(row.failedAt).not.toBeNull();
    expect(logs()).toMatch(/"level":50[^\n]*"event":"email.failed"/);
  });

  it('gives up at once on a request Resend refuses, but keeps trying after a rate limit', async () => {
    const [refused] = await save([message(4)]);
    await deliverEmails(depsAt(failingSender(422).sender), [refused!]);
    expect((await rowOf(refused!)).status).toBe('FAILED');
    const [limited] = await save([message(5)]);
    await deliverEmails(depsAt(failingSender(429).sender), [limited!]);
    expect((await rowOf(limited!)).status).toBe('PENDING');
  });

  it('sends an email once when two senders run at the same time', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const sent: string[] = [];
    const slow: EmailSender = {
      async send(m) {
        await gate;
        sent.push(m.to);
        return { id: 'x' };
      },
    };
    const ids = await save([message(6), message(7)]);
    const first = deliverEmails(depsAt(slow), ids);
    const second = runOutbox(depsAt(slow));
    await new Promise((r) => setTimeout(r, 100));
    release();
    await Promise.all([first, second]);
    expect(sent.sort()).toEqual([message(6).to, message(7).to].sort());
  });

  it('takes an email again when its sender died, only after the lease, with the same key', async () => {
    const now = new Date();
    // As left by a sender that claimed it and never finished.
    const [id] = await save([message(8)], {
      nextAttemptAt: new Date(now.getTime() + CLAIM_LEASE_MS),
    });
    await db.emailOutbox.update({ where: { id: id! }, data: { attempts: 1 } });
    const sender = createMemorySender();
    await runOutbox(depsAt(sender, now));
    expect(sender.sent).toHaveLength(0);
    await runOutbox(depsAt(sender, new Date(now.getTime() + CLAIM_LEASE_MS + 1000)));
    expect(sender.sent.map((m) => m.idempotencyKey)).toEqual([id]);
    expect(await rowOf(id!)).toMatchObject({ status: 'SENT', attempts: 2 });
  });

  it('never sends an email left past the window by downtime; gives it up instead', async () => {
    const [id] = await save([message(30)], {
      createdAt: new Date(Date.now() - OUTBOX_RETRY_WINDOW_MS - 60_000),
    });
    const sender = createMemorySender();
    await deliverEmails(depsAt(sender), [id!]);
    expect(sender.sent).toHaveLength(0);
    const report = await runOutbox(depsAt(sender, new Date(Date.now() + 1000)));
    expect(sender.sent).toHaveLength(0);
    expect(report.failed).toBe(1);
    expect(await rowOf(id!)).toMatchObject({ status: 'FAILED', lastError: 'retry window ended' });
  });

  it('stops between emails on shutdown', async () => {
    await save([message(31), message(32)]);
    const sender = createMemorySender();
    const report = await runOutbox({
      ...depsAt(sender, new Date(Date.now() + 1000)),
      shouldStop: () => sender.sent.length >= 1,
    });
    expect(report.sent).toBe(1);
    expect(sender.sent).toHaveLength(1);
  });

  it('never logs the address or the body', () => {
    expect(logs()).toContain('"event":"email.sent"');
    expect(logs()).not.toContain('@example.test');
    expect(logs()).not.toContain(`secret-body-${tag}`);
  });
});

describe('retention', () => {
  it('deletes sent emails after 7 days and given-up ones after 30, never pending ones', async () => {
    const now = Date.now();
    const days = (n: number) => new Date(now - n * 24 * 60 * 60_000);
    const [sentOld, sentNew, failedOld, failedNew, pendingOld] = await save(
      [message(10), message(11), message(12), message(13), message(14)],
      { nextAttemptAt: new Date(now + 60 * 60_000) },
    );
    await db.emailOutbox.update({
      where: { id: sentOld! },
      data: { status: 'SENT', sentAt: days(8) },
    });
    await db.emailOutbox.update({
      where: { id: sentNew! },
      data: { status: 'SENT', sentAt: days(6) },
    });
    await db.emailOutbox.update({
      where: { id: failedOld! },
      data: { status: 'FAILED', failedAt: days(31) },
    });
    await db.emailOutbox.update({
      where: { id: failedNew! },
      data: { status: 'FAILED', failedAt: days(29) },
    });
    await db.emailOutbox.update({ where: { id: pendingOld! }, data: { createdAt: days(40) } });
    await runOutbox(depsAt(createMemorySender()));
    const left = new Set(
      (
        await db.emailOutbox.findMany({
          where: { id: { in: [sentOld!, sentNew!, failedOld!, failedNew!, pendingOld!] } },
          select: { id: true },
        })
      ).map((r) => r.id),
    );
    expect(left).toEqual(new Set([sentNew, failedNew, pendingOld]));
  });

  it('refuses rows that break its rules', async () => {
    const [id] = await save([message(20)]);
    await expect(
      db.emailOutbox.update({ where: { id: id! }, data: { status: 'SENT' } }),
    ).rejects.toThrow();
    await expect(
      db.$transaction((tx) =>
        queueEmails(tx, orgId, 'GATEWAY_CHANGE', [
          { to: 'a@b.test, c@d.test', subject: 's', text: 't' },
        ]),
      ),
    ).rejects.toThrow();
    await expect(
      db.$transaction((tx) =>
        queueEmails(tx, orgId, 'GATEWAY_CHANGE', [{ to: 'a@b.test', subject: 'a\nb', text: 't' }]),
      ),
    ).rejects.toThrow();
  });
});
