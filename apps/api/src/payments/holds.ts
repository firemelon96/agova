import type { PrismaClient } from '@agova/db';
import {
  GatewayError,
  openSecret,
  type GatewayCheckout,
  type PaymentGatewayClient,
} from '@agova/payments';
import type { Logger } from 'pino';
import { loadDetail, lockRentalOf } from '../bookings/bookings';
import {
  notifyBookingConfirmed,
  notifyRequestExpired,
  type BookingNotifier,
} from '../public/notify';
import { secretKeyContext } from './gateway';
import {
  applyPaidCheckout,
  confirmedNow,
  gatewayFailure as failure,
  settleLogLevel,
  type SettleResult,
} from './settle';

// Hold expiry (ADR-0005 part 6). Every minute, inside the API: a PENDING booking whose 15-minute
// hold has ended is settled with PayMongo before its seats go back.
//
// - Its checkout is closed at PayMongo first. PayMongo refuses to close a paid checkout, and then
//   AGOVA asks for it: a paid one confirms the booking as its webhook would have (the backstop
//   for a webhook that never arrives). Only a closed, unpaid checkout releases the seats.
// - PayMongo unreachable: the hold is kept and tried again next minute. Nothing is assumed.
// - No way to ask (account disconnected, keys revoked or unreadable): the seats are released
//   anyway and it is logged; a payment arriving later is a late payment (part 5).
// - Each booking is locked with FOR UPDATE SKIP LOCKED while PayMongo is asked, so two sweeps
//   (two instances) or a sweep and a webhook never settle one booking at once.
//
// Checkouts of attempts that ended otherwise (a cancelled booking, a release that could not
// close its checkout) are closed too: `checkoutUrl` is cleared once a checkout is known to be
// closed at PayMongo, so a set `checkoutUrl` on an ended attempt means "still to close".

export const HOLD_SWEEP_INTERVAL_MS = 60_000;
/** Bookings, and separately checkouts, handled per run; the rest wait for the next minute. */
export const HOLD_SWEEP_BATCH = 50;
export const HOLD_EXPIRED_REASON = 'Deposit not paid before the hold ended.';
/** A guest's request the business did not answer in time (ADR-0004 decision 3). */
export const REQUEST_EXPIRED_REASON = 'The business did not reply to the request in time.';
/** Two PayMongo calls of at most 10 seconds each, while the booking is locked. */
const SWEEP_TRANSACTION_MS = 30_000;

export interface HoldSweepDeps {
  db: PrismaClient;
  client: PaymentGatewayClient;
  /** From PAYMENT_KEYS_SECRET; null: PayMongo cannot be asked, holds are released unasked. */
  keysKey: Buffer | null;
  /**
   * Production: live keys only (ADR-0005). A test account's checkouts are still closed, but one
   * found paid is not settled: test mode moves no money. The booking expires as unpaid.
   */
  liveKeysOnly: boolean;
  notifier: BookingNotifier;
  log: Logger;
  /** Only these organizations; the server sweeps all. Tests keep to their own data. */
  organizationIds?: string[];
  /** Checked between items: true stops the run (shutdown). */
  shouldStop?: () => boolean;
}

export interface HoldSweepReport {
  /** Holds released: the booking EXPIRED and its seats returned. */
  expired: number;
  /** Holds found paid at PayMongo, settled as the webhook would have. */
  settled: number;
  /** Holds kept because PayMongo could not be reached. */
  kept: number;
  /** Checkouts of ended attempts closed (or found paid). */
  closed: number;
}

/**
 * - CLOSED: expired at PayMongo, unpaid: it can no longer be paid.
 * - PAID: PayMongo reports a paid payment.
 * - OPEN: PayMongo refused to close it and it is still active (a payment may be under way).
 * - UNKNOWN: PayMongo does not know it with these keys (another account or mode since).
 */
type CheckoutState =
  | { kind: 'CLOSED' }
  | { kind: 'PAID'; checkout: GatewayCheckout }
  | { kind: 'OPEN' }
  | { kind: 'UNKNOWN' };

/**
 * Closes a checkout so it can no longer be paid; when PayMongo refuses, asks why. Throws
 * GatewayError when PayMongo cannot be reached or refuses the keys.
 */
async function closeCheckout(
  client: PaymentGatewayClient,
  secretKey: string,
  checkoutId: string,
): Promise<CheckoutState> {
  try {
    await client.expireCheckout(secretKey, checkoutId);
    return { kind: 'CLOSED' };
  } catch (err) {
    if (!(err instanceof GatewayError) || err.kind !== 'REJECTED') throw err;
  }
  // Refused: paid, being paid, or already expired. Never assume which.
  let checkout: GatewayCheckout;
  try {
    checkout = await client.getCheckout(secretKey, checkoutId);
  } catch (err) {
    if (err instanceof GatewayError && err.kind === 'REJECTED') return { kind: 'UNKNOWN' };
    throw err;
  }
  if (checkout.payment) return { kind: 'PAID', checkout };
  return checkout.state === 'EXPIRED' ? { kind: 'CLOSED' } : { kind: 'OPEN' };
}

/** One run stops taking new items after this, so a slow PayMongo never stretches it for long. */
const SWEEP_BUDGET_MS = 45_000;

/** Runs both steps once. Each booking and checkout is handled on its own; one failure is logged. */
export async function sweepHolds(deps: HoldSweepDeps): Promise<HoldSweepReport> {
  const report: HoldSweepReport = { expired: 0, settled: 0, kept: 0, closed: 0 };
  const keys = secretKeys(deps);
  const scope = deps.organizationIds ? { organizationId: { in: deps.organizationIds } } : {};
  const deadline = Date.now() + SWEEP_BUDGET_MS;
  const enough = () => Date.now() > deadline || deps.shouldStop?.() === true;

  const due = await deps.db.booking.findMany({
    where: { ...scope, status: 'PENDING', holdExpiresAt: { lte: new Date() } },
    select: { id: true, organizationId: true },
    // A hold kept for later is touched, so it moves behind the others and never blocks them.
    orderBy: { updatedAt: 'asc' },
    take: HOLD_SWEEP_BATCH,
  });
  for (const booking of due) {
    if (enough()) return report;
    try {
      const account = await keys(booking.organizationId);
      const outcome = await releaseHold(deps, account, booking);
      if (outcome !== 'SKIPPED') report[outcome] += 1;
    } catch (err) {
      deps.log.error(
        { event: 'hold.release_failed', bookingId: booking.id, ...failure(err) },
        'Hold not released',
      );
    }
  }

  // Ended attempts whose checkout may still be open at PayMongo.
  if (deps.keysKey !== null) {
    const open = await deps.db.payment.findMany({
      where: {
        ...scope,
        provider: 'PAYMONGO',
        status: { in: ['CANCELLED', 'EXPIRED'] },
        checkoutUrl: { not: null },
        providerReference: { not: null },
      },
      select: { id: true, organizationId: true, providerReference: true },
      orderBy: { updatedAt: 'asc' },
      take: HOLD_SWEEP_BATCH,
    });
    for (const attempt of open) {
      if (enough()) return report;
      try {
        if (await closeEndedCheckout(deps, await keys(attempt.organizationId), attempt)) {
          report.closed += 1;
        }
      } catch (err) {
        deps.log.error(
          { event: 'checkout.close_failed', paymentId: attempt.id, ...failure(err) },
          'Checkout not closed',
        );
      }
    }
  }
  return report;
}

/** The organization's PayMongo secret key, opened once per run; null when there is none. */
/**
 * The organization's account for one run: its secret key (null when there is none or it cannot
 * be opened), and whether a checkout found paid may be settled (false for a test account on a
 * live-keys-only server).
 */
interface SweepAccount {
  secretKey: string | null;
  settles: boolean;
}

function secretKeys({ db, keysKey, liveKeysOnly, log }: HoldSweepDeps) {
  const cache = new Map<string, SweepAccount>();
  return async (organizationId: string): Promise<SweepAccount> => {
    if (cache.has(organizationId)) return cache.get(organizationId)!;
    let key: string | null = null;
    let settles = true;
    if (keysKey !== null) {
      const row = await db.organizationGateway.findUnique({
        where: { organizationId },
        select: { secretKeyCiphertext: true, mode: true },
      });
      if (row) {
        settles = !(liveKeysOnly && row.mode === 'TEST');
        try {
          key = openSecret(keysKey, row.secretKeyCiphertext, secretKeyContext(organizationId));
        } catch (err) {
          log.error(
            { event: 'hold.key_unreadable', organizationId, ...failure(err) },
            'Stored PayMongo key could not be opened',
          );
        }
      }
    }
    const account = { secretKey: key, settles };
    cache.set(organizationId, account);
    return account;
  };
}

interface LockedHold {
  /** Null for a rental booking (ADR-0021). */
  departureId: string | null;
  rentalServiceId: string | null;
  seatsHeld: number;
  isPrivate: boolean;
  /** A request still waiting for the business: it has no checkout yet. */
  unanswered: boolean;
}

async function releaseHold(
  deps: HoldSweepDeps,
  { secretKey, settles }: SweepAccount,
  booking: { id: string; organizationId: string },
): Promise<'SKIPPED' | 'expired' | 'settled' | 'kept'> {
  const { db, client, log } = deps;
  const organizationId = booking.organizationId;
  const logged = { organizationId, bookingId: booking.id };

  const result = await db.$transaction(
    async (
      tx,
    ): Promise<
      | { kind: 'SKIPPED' }
      | { kind: 'KEPT'; error: unknown }
      | { kind: 'SETTLED'; settled: SettleResult }
      | { kind: 'EXPIRED'; unclosed: number; testPaid: number; unanswered: boolean }
    > => {
      // Skipped when a webhook or another sweep holds it, or it changed since it was listed.
      const [hold] = await tx.$queryRaw<LockedHold[]>`
        SELECT "departureId", "rentalServiceId", "seatsHeld", "isPrivate",
          ("isRequest" AND "approvedAt" IS NULL) AS unanswered
        FROM booking
        WHERE id = ${booking.id}::uuid AND "organizationId" = ${organizationId}::uuid
          AND status = 'PENDING' AND "holdExpiresAt" <= now()
        FOR UPDATE SKIP LOCKED`;
      if (!hold) return { kind: 'SKIPPED' };

      const attempts = await tx.payment.findMany({
        where: { organizationId, bookingId: booking.id, provider: 'PAYMONGO', status: 'PENDING' },
        select: { id: true, providerReference: true },
      });
      const closed: string[] = [];
      let unclosed = 0;
      let testPaid = 0;
      for (const attempt of attempts) {
        if (!attempt.providerReference || secretKey === null) {
          unclosed += 1;
          continue;
        }
        let state: CheckoutState;
        try {
          state = await closeCheckout(client, secretKey, attempt.providerReference);
        } catch (err) {
          if (err instanceof GatewayError && err.kind === 'INVALID_KEYS') {
            unclosed += 1;
            continue;
          }
          // Unreachable, or an answer AGOVA cannot read: nothing changes; next minute again.
          return { kind: 'KEPT', error: err };
        }
        if (state.kind === 'UNKNOWN') {
          unclosed += 1;
          continue;
        }
        if (state.kind === 'OPEN') {
          return { kind: 'KEPT', error: new Error('Checkout still active at PayMongo') };
        }
        if (state.kind === 'PAID' && settles) {
          return {
            kind: 'SETTLED',
            settled: await applyPaidCheckout(tx, organizationId, state.checkout),
          };
        }
        // A test payment on a live-keys-only server: no money moved, so the hold ends unpaid.
        if (state.kind === 'PAID') testPaid += 1;
        closed.push(attempt.id);
      }

      // A rental booking's holds go with its status: its rental is locked first (ADR-0021).
      await lockRentalOf(tx, organizationId, hold);
      await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: 'EXPIRED',
          holdExpiresAt: null,
          statusChanges: {
            create: {
              fromStatus: 'PENDING',
              toStatus: 'EXPIRED',
              reason: hold.unanswered ? REQUEST_EXPIRED_REASON : HOLD_EXPIRED_REASON,
              changedById: null,
            },
          },
        },
      });
      // The booking keeps `seatsHeld`: a late payment takes the same seats again (part 5).
      const released =
        hold.departureId === null
          ? 1
          : await tx.$executeRaw`
        UPDATE departure
        SET "seatsTaken" = "seatsTaken" - ${hold.seatsHeld},
            "isPrivate" = "isPrivate" AND NOT ${hold.isPrivate},
            "updatedAt" = now()
        WHERE id = ${hold.departureId}::uuid AND "organizationId" = ${organizationId}::uuid`;
      if (released !== 1) throw new Error('Departure of a booking was not found');
      // Closed at PayMongo: the checkout is gone. Not closed: kept, so it is closed later.
      await tx.payment.updateMany({
        where: { id: { in: closed } },
        data: { status: 'EXPIRED', checkoutUrl: null },
      });
      await tx.payment.updateMany({
        where: { organizationId, bookingId: booking.id, provider: 'PAYMONGO', status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      return { kind: 'EXPIRED', unclosed, testPaid, unanswered: hold.unanswered };
    },
    { timeout: SWEEP_TRANSACTION_MS },
  );

  switch (result.kind) {
    case 'SKIPPED':
      return 'SKIPPED';
    case 'KEPT':
      await db.booking.update({ where: { id: booking.id }, data: { updatedAt: new Date() } });
      log.warn(
        { event: 'hold.kept', ...logged, ...failure(result.error) },
        'Hold kept: PayMongo could not be asked',
      );
      return 'kept';
    case 'EXPIRED':
      if (result.testPaid > 0) {
        log.error(
          { event: 'hold.test_payment_ignored', ...logged, testPaid: result.testPaid },
          'Test-mode payment not accepted on this server; hold released',
        );
      }
      if (result.unclosed > 0) {
        log.error(
          { event: 'hold.expired_unasked', ...logged, unclosed: result.unclosed },
          'Hold released without asking PayMongo',
        );
      } else {
        log.info({ event: 'hold.expired', ...logged }, 'Hold released');
      }
      if (result.unanswered) await notifyUnanswered(deps, organizationId, booking.id);
      return 'expired';
    case 'SETTLED':
      if (result.settled.outcome === 'AMOUNT_MISMATCH') {
        // Paid, but not what AGOVA asked for (it sets the amount itself, so this should never
        // happen): left PENDING with its seats for staff, behind the other holds.
        await db.booking.update({ where: { id: booking.id }, data: { updatedAt: new Date() } });
      }
      log[settleLogLevel(result.settled.outcome)](
        { event: 'hold.settled', ...logged, ...result.settled },
        'Hold found paid at PayMongo',
      );
      await notifyIfConfirmed(deps, organizationId, result.settled);
      return 'settled';
  }
}

/** Returns whether the checkout is now known to be closed (or was found paid). */
async function closeEndedCheckout(
  deps: HoldSweepDeps,
  { secretKey, settles }: SweepAccount,
  attempt: { id: string; organizationId: string; providerReference: string | null },
): Promise<boolean> {
  const { db, client, log } = deps;
  const logged = { organizationId: attempt.organizationId, paymentId: attempt.id };
  const forget = async (reason: string) => {
    // Nothing more AGOVA can do: stop trying, and leave it for staff in the log.
    await db.payment.update({ where: { id: attempt.id }, data: { checkoutUrl: null } });
    log.error({ event: 'checkout.unclosable', ...logged, reason }, 'Checkout left open');
    return false;
  };
  if (secretKey === null || !attempt.providerReference) return forget('no_gateway');

  const later = async (fields: object) => {
    // Touched, so it moves behind the others.
    await db.payment.update({ where: { id: attempt.id }, data: { updatedAt: new Date() } });
    log.warn({ event: 'checkout.close_later', ...logged, ...fields }, 'Checkout not closed');
    return false;
  };
  let state: CheckoutState;
  try {
    state = await closeCheckout(client, secretKey, attempt.providerReference);
  } catch (err) {
    if (err instanceof GatewayError && err.kind !== 'UNAVAILABLE') return forget(err.kind);
    return later(failure(err));
  }
  if (state.kind === 'UNKNOWN') return forget('unknown_checkout');
  if (state.kind === 'OPEN') return later({ reason: 'still_active' });
  if (state.kind === 'CLOSED') {
    await db.payment.update({ where: { id: attempt.id }, data: { checkoutUrl: null } });
    log.info({ event: 'checkout.closed', ...logged }, 'Checkout closed');
    return true;
  }
  if (!settles) {
    // A test payment on a live-keys-only server: nothing moved, nothing to record.
    await db.payment.update({ where: { id: attempt.id }, data: { checkoutUrl: null } });
    log.error(
      { event: 'checkout.test_payment_ignored', ...logged },
      'Test-mode payment not accepted on this server',
    );
    return true;
  }
  const checkout = state.checkout;
  const settled = await db.$transaction(async (tx) => {
    const applied = await applyPaidCheckout(tx, attempt.organizationId, checkout);
    await tx.payment.update({ where: { id: attempt.id }, data: { checkoutUrl: null } });
    return applied;
  });
  log[settleLogLevel(settled.outcome)](
    { event: 'checkout.found_paid', ...logged, ...settled },
    'Ended attempt found paid at PayMongo',
  );
  await notifyIfConfirmed(deps, attempt.organizationId, settled);
  return true;
}

/** Tells the guest their request expired unanswered. Never throws. */
async function notifyUnanswered(
  { db, notifier, log }: HoldSweepDeps,
  organizationId: string,
  bookingId: string,
): Promise<void> {
  try {
    const organization = await db.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, timezone: true, currency: true },
    });
    const booking = await loadDetail(db, organization, bookingId);
    await notifyRequestExpired(notifier, organization, booking, log);
  } catch (err) {
    log.warn(
      { event: 'hold.notify_failed', organizationId, ...failure(err) },
      'Expired request email not sent',
    );
  }
}

async function notifyIfConfirmed(
  { db, notifier, log }: HoldSweepDeps,
  organizationId: string,
  settled: SettleResult,
): Promise<void> {
  if (!confirmedNow(settled)) return;
  try {
    const organization = await db.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, name: true, timezone: true, currency: true },
    });
    const booking = await loadDetail(db, organization, settled.bookingId);
    await notifyBookingConfirmed(notifier, organization, booking, log);
  } catch (err) {
    log.warn(
      { event: 'hold.notify_failed', organizationId, ...failure(err) },
      'New online booking email not sent',
    );
  }
}

/**
 * Runs sweepHolds every `intervalMs`, never two at once in this process. `stop` waits for a run
 * in progress, for a clean shutdown.
 */
export function startHoldSweeper(
  deps: HoldSweepDeps,
  intervalMs = HOLD_SWEEP_INTERVAL_MS,
): { stop: () => Promise<void> } {
  let running: Promise<void> | null = null;
  let stopped = false;
  const tick = () => {
    if (running || stopped) return;
    running = sweepHolds({ ...deps, shouldStop: () => stopped })
      .then((report) => {
        if (report.expired + report.settled + report.kept + report.closed > 0) {
          deps.log.info({ event: 'hold.sweep', ...report }, 'Holds swept');
        }
      })
      .catch((err: unknown) =>
        deps.log.error({ event: 'hold.sweep_failed', ...failure(err) }, 'Hold sweep failed'),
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
