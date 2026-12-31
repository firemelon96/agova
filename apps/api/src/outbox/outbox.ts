import type { PrismaClient } from '@agova/db';
import { EmailSendError, type EmailMessage, type EmailSender } from '@agova/notifications';
import type { Logger } from 'pino';
import type { Tx } from '../bookings/bookings';

// Security warning emails, and emails about a business's domain (ADR-0017 decision 8), with
// retries (owner decision, 2026-12-08; ADR-0005). An email is saved
// in the same transaction as the change it reports, so a crash or a provider outage cannot lose
// it; it is sent at once after the answer, then retried by a loop inside the API (like the hold
// sweep, no Redis) for 24 hours.
//
// Claiming: a sender takes a row by moving its next attempt CLAIM_LEASE_MS ahead in one UPDATE
// (FOR UPDATE SKIP LOCKED), so two senders never take the same row at once, and a sender that
// dies mid-send lets it go again when the lease ends. The loop claims one row at a time, so a
// lease always outlasts the send it covers (security review, 2026-12-08). Rows older than the
// retry window are never sent: after downtime they are given up, because Resend may have
// forgotten their key. The row id is Resend's idempotency key:
// sending again after such a crash returns Resend's first answer instead of a second email.

export type OutboxKind = 'GATEWAY_CHANGE' | 'ADMIN_CHANGE' | 'DOMAIN_CHANGE';

/** How long an email is retried, from when it was saved. Resend remembers a key as long. */
export const OUTBOX_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The wait after each failed attempt: 1, 5, 15 and 30 minutes, then every hour. */
const RETRY_DELAYS_MS = [1, 5, 15, 30].map((minutes) => minutes * 60 * 1000);
const LAST_RETRY_DELAY_MS = 60 * 60 * 1000;

/** Longer than a send can take (the Resend sender gives up after 10 seconds). */
export const CLAIM_LEASE_MS = 2 * 60 * 1000;

export const OUTBOX_INTERVAL_MS = 60 * 1000;
/** Emails one pass sends at most, one at a time: each claim's lease covers only its own send. */
const MAX_PER_RUN = 100;

/** Sent emails are deleted after 7 days; given-up ones are kept 30 days for the operator. */
const SENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const FAILED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface OutboxDeps {
  db: PrismaClient;
  sender: EmailSender;
  log: Logger;
  /** For tests. */
  now?: () => Date;
  /** For tests: only these organizations' emails (others may be in the same database). */
  organizationIds?: string[];
}

interface ClaimedRow {
  id: string;
  organizationId: string;
  kind: OutboxKind;
  toAddress: string;
  subject: string;
  body: string;
  attempts: number;
  createdAt: Date;
}

export type AttemptOutcome = 'SENT' | 'RETRY' | 'FAILED';

/** Saves emails with the change they report; returns their ids, to send after the answer. */
export async function queueEmails(
  tx: Tx,
  organizationId: string,
  kind: OutboxKind,
  messages: readonly EmailMessage[],
): Promise<string[]> {
  if (messages.length === 0) return [];
  const rows = await tx.emailOutbox.createManyAndReturn({
    data: messages.map((m) => ({
      organizationId,
      kind,
      toAddress: m.to,
      subject: m.subject,
      body: m.text,
    })),
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** The wait after `attempts` failed attempts. */
export function retryDelayMs(attempts: number): number {
  return RETRY_DELAYS_MS[attempts - 1] ?? LAST_RETRY_DELAY_MS;
}

/**
 * A request the provider will refuse every time (Resend: 400 validation, 422 invalid
 * parameter). Everything else may pass later: 401/403 are fixed by the operator, 409 is the same
 * key still in progress, 429 and 5xx are passing, and network errors carry no status.
 */
export function isPermanentFailure(err: unknown): boolean {
  return err instanceof EmailSendError && (err.status === 400 || err.status === 422);
}

/** What may be logged about a failure: never the address or the body. */
function errorKind(err: unknown): string {
  if (err instanceof EmailSendError) return err.message;
  return err instanceof Error ? err.name : 'unknown error';
}

async function claim(
  db: PrismaClient,
  now: Date,
  ids: readonly string[] | null,
  organizationIds?: readonly string[],
): Promise<ClaimedRow[]> {
  const leaseEnd = new Date(now.getTime() + CLAIM_LEASE_MS);
  const windowStart = new Date(now.getTime() - OUTBOX_RETRY_WINDOW_MS);
  const scoped = organizationIds !== undefined;
  const orgs = organizationIds ?? [];
  return ids === null
    ? db.$queryRaw<ClaimedRow[]>`
        UPDATE email_outbox SET attempts = attempts + 1, "nextAttemptAt" = ${leaseEnd}
        WHERE id IN (
          SELECT id FROM email_outbox
          WHERE status = 'PENDING' AND "nextAttemptAt" <= ${now} AND "createdAt" > ${windowStart}
            AND (NOT ${scoped} OR "organizationId" = ANY(${orgs}::uuid[]))
          ORDER BY "nextAttemptAt"
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, "organizationId", kind::text AS kind, "toAddress", subject, body, attempts,
          "createdAt"`
    : db.$queryRaw<ClaimedRow[]>`
        UPDATE email_outbox SET attempts = attempts + 1, "nextAttemptAt" = ${leaseEnd}
        WHERE id IN (
          SELECT id FROM email_outbox
          WHERE id = ANY(${ids}::uuid[]) AND status = 'PENDING' AND attempts = 0
            AND "createdAt" > ${windowStart}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, "organizationId", kind::text AS kind, "toAddress", subject, body, attempts,
          "createdAt"`;
}

/** Sends one claimed email and records the result. Never throws for a send failure. */
async function attempt(
  { db, sender, log }: OutboxDeps,
  row: ClaimedRow,
  now: () => Date,
): Promise<AttemptOutcome> {
  const context = {
    outboxId: row.id,
    organizationId: row.organizationId,
    kind: row.kind,
    attempts: row.attempts,
  };
  try {
    await sender.send(
      { to: row.toAddress, subject: row.subject, text: row.body },
      { idempotencyKey: row.id },
    );
  } catch (err) {
    const at = now();
    const next = new Date(at.getTime() + retryDelayMs(row.attempts));
    const expired = next.getTime() > row.createdAt.getTime() + OUTBOX_RETRY_WINDOW_MS;
    const error = errorKind(err);
    if (isPermanentFailure(err) || expired) {
      await db.emailOutbox.updateMany({
        where: { id: row.id, status: 'PENDING' },
        data: { status: 'FAILED', failedAt: at, lastError: error },
      });
      log.error(
        { ...context, event: 'email.failed', error, permanent: isPermanentFailure(err) },
        'Email given up',
      );
      return 'FAILED';
    }
    await db.emailOutbox.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: { nextAttemptAt: next, lastError: error },
    });
    log.warn(
      { ...context, event: 'email.retry_scheduled', error, nextAttemptAt: next.toISOString() },
      'Email not sent; will retry',
    );
    return 'RETRY';
  }
  await db.emailOutbox.updateMany({
    where: { id: row.id, status: 'PENDING' },
    data: { status: 'SENT', sentAt: now(), lastError: null },
  });
  log.info({ ...context, event: 'email.sent' }, 'Email sent');
  return 'SENT';
}

/**
 * Sends emails just saved, right after the answer: those never tried yet (not by the time, so a
 * clock behind the database's cannot delay them). Never throws: it runs after the answer, and
 * an unhandled rejection would stop the API. Anything not sent is left to the loop.
 */
export async function deliverEmails(deps: OutboxDeps, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const now = deps.now ?? (() => new Date());
  try {
    const rows = await claim(deps.db, now(), ids);
    await Promise.all(rows.map((row) => attempt(deps, row, now)));
  } catch (err) {
    deps.log.error(
      { event: 'email.deliver_failed', errorName: err instanceof Error ? err.name : typeof err },
      'Could not send saved emails; the outbox loop will retry',
    );
  }
}

/**
 * Gives up emails past the retry window that are not being sent (their lease, if any, ended): left
 * after downtime longer than the window. Logged as errors, like any email given up.
 */
async function giveUpExpired(deps: OutboxDeps, now: Date): Promise<number> {
  const windowStart = new Date(now.getTime() - OUTBOX_RETRY_WINDOW_MS);
  const where = {
    ...(deps.organizationIds ? { organizationId: { in: deps.organizationIds } } : {}),
    status: 'PENDING' as const,
    createdAt: { lte: windowStart },
    nextAttemptAt: { lte: now },
  };
  const expired = await deps.db.emailOutbox.findMany({
    where,
    select: { id: true, organizationId: true, kind: true, attempts: true },
  });
  if (expired.length === 0) return 0;
  await deps.db.emailOutbox.updateMany({
    where: { ...where, id: { in: expired.map((e) => e.id) } },
    data: { status: 'FAILED', failedAt: now, lastError: 'retry window ended' },
  });
  for (const e of expired) {
    deps.log.error(
      {
        outboxId: e.id,
        organizationId: e.organizationId,
        kind: e.kind,
        attempts: e.attempts,
        event: 'email.failed',
        error: 'retry window ended',
        permanent: false,
      },
      'Email given up',
    );
  }
  return expired.length;
}

export interface OutboxReport {
  sent: number;
  retried: number;
  failed: number;
  deleted: number;
}

/** One pass of the loop: due emails, one batch at a time, then old rows deleted. */
export async function runOutbox(
  deps: OutboxDeps & { shouldStop?: () => boolean },
): Promise<OutboxReport> {
  const now = deps.now ?? (() => new Date());
  const report: OutboxReport = { sent: 0, retried: 0, failed: 0, deleted: 0 };
  report.failed += await giveUpExpired(deps, now());
  for (let i = 0; i < MAX_PER_RUN; i += 1) {
    // Checked before each email: a shutdown waits for one send at most.
    if (deps.shouldStop?.()) return report;
    const [row] = await claim(deps.db, now(), null, deps.organizationIds);
    if (!row) break;
    const outcome = await attempt(deps, row, now);
    if (outcome === 'SENT') report.sent += 1;
    else if (outcome === 'RETRY') report.retried += 1;
    else report.failed += 1;
  }
  const at = now().getTime();
  const { count } = await deps.db.emailOutbox.deleteMany({
    where: {
      ...(deps.organizationIds ? { organizationId: { in: deps.organizationIds } } : {}),
      OR: [
        { status: 'SENT', sentAt: { lt: new Date(at - SENT_RETENTION_MS) } },
        { status: 'FAILED', failedAt: { lt: new Date(at - FAILED_RETENTION_MS) } },
      ],
    },
  });
  report.deleted = count;
  return report;
}

/** Runs the outbox every OUTBOX_INTERVAL_MS; stop() waits for a pass in progress. */
export function startEmailOutbox(
  deps: OutboxDeps,
  intervalMs = OUTBOX_INTERVAL_MS,
): { stop: () => Promise<void> } {
  let running: Promise<void> | null = null;
  let stopped = false;
  const tick = () => {
    if (running || stopped) return;
    running = runOutbox({ ...deps, shouldStop: () => stopped })
      .then((report) => {
        if (report.sent + report.retried + report.failed + report.deleted > 0) {
          deps.log.info({ event: 'email.outbox', ...report }, 'Email outbox run');
        }
      })
      .catch((err: unknown) =>
        deps.log.error(
          { event: 'email.outbox_failed', errorName: err instanceof Error ? err.name : typeof err },
          'Email outbox run failed',
        ),
      )
      .finally(() => {
        running = null;
      });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
