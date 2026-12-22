import type { PrismaClient } from '@agova/db';
import { REQUEST_PAY_MIN_MINUTES, type BookingDetail } from '@agova/validation';
import { onDeparture } from '../catalog/departure-kinds';
import { DomainError } from '../http';
import {
  createDepositAttempt,
  loadDetail,
  releaseSeats,
  requestPayBy,
  type BookingOrganization,
  type GuestCheckout,
  type Tx,
} from './bookings';

// Answering a guest's request (ADR-0004 decision 3; owner decisions, 2026-12-08). Staff with
// `bookings:manage` approve or decline a request while its reply time lasts:
// - approved without a deposit, it is CONFIRMED;
// - approved with one, it stays PENDING while the guest pays: a checkout opens and the hold moves
//   to the pay deadline. Only the verified webhook confirms it (CLAUDE.md rule 7);
// - declined, it is CANCELLED and its seats go back.
// Approving, declining and the hold sweep all lock the booking row, so exactly one of them wins.

export const NOT_A_REQUEST_MESSAGE = 'This booking is not a request.';
export const REQUEST_EXPIRED_MESSAGE =
  'This request expired: the reply time ended, and its seats are free again.';
export const REQUEST_CLOSED_MESSAGE = 'This request was declined or cancelled.';
export const REQUEST_ANSWERED_MESSAGE = 'This request was already answered.';
export const REQUEST_APPROVED_MESSAGE =
  'This request is already approved. Cancel the booking instead.';
export const APPROVE_NEEDS_PAYMENTS_MESSAGE =
  'This request needs a deposit paid online. Connect PayMongo in Payments, then approve it.';
export const TOO_LATE_TO_PAY_MESSAGE = `This departure starts in less than ${REQUEST_PAY_MIN_MINUTES} minutes: too soon for the guest to pay the deposit online. Contact the guest, or decline the request.`;
export const REQUEST_APPROVED_REASON = 'Request approved.';
export const REQUEST_DECLINED_REASON = 'Request declined.';

/** An organization answering requests: `slug` for the guest's link back from checkout. */
export interface RequestOrganization extends BookingOrganization {
  name: string;
  slug: string | null;
}

interface RequestState {
  isRequest: boolean;
  status: string;
  approvedAt: Date | null;
  holdExpiresAt: Date | null;
}

interface LockedRequest extends RequestState {
  departureId: string;
  seatsHeld: number;
  isPrivate: boolean;
  startsAt: Date;
}

/** Throws unless the request still waits for an answer at `now`. */
function refuseUnlessWaiting(request: RequestState, now: Date): void {
  if (!request.isRequest) throw new DomainError('CONFLICT', NOT_A_REQUEST_MESSAGE);
  if (request.status === 'CANCELLED') throw new DomainError('CONFLICT', REQUEST_CLOSED_MESSAGE);
  if (
    request.status === 'EXPIRED' ||
    (request.status === 'PENDING' &&
      (request.holdExpiresAt === null || request.holdExpiresAt <= now))
  ) {
    throw new DomainError('CONFLICT', REQUEST_EXPIRED_MESSAGE);
  }
  if (request.status !== 'PENDING' || request.approvedAt !== null) {
    throw new DomainError('CONFLICT', REQUEST_ANSWERED_MESSAGE);
  }
}

/** With a deposit, the guest needs time to pay before the departure (owner decision, 2026-12-08). */
function refuseTooLateToPay(startsAt: Date, now: Date): void {
  if (startsAt.getTime() - now.getTime() < REQUEST_PAY_MIN_MINUTES * 60_000) {
    throw new DomainError('CONFLICT', TOO_LATE_TO_PAY_MESSAGE);
  }
}

async function lockRequest(
  tx: Tx,
  organizationId: string,
  bookingId: string,
): Promise<LockedRequest | null> {
  const [row] = await tx.$queryRaw<LockedRequest[]>`
    SELECT b."isRequest", b.status::text AS status, b."approvedAt", b."holdExpiresAt",
      b."departureId", b."seatsHeld", b."isPrivate", d."startsAt"
    FROM booking b JOIN departure d ON d.id = b."departureId"
    WHERE b.id = ${bookingId}::uuid AND b."organizationId" = ${organizationId}::uuid
    FOR UPDATE OF b`;
  return row ?? null;
}

/**
 * Approves a waiting request. Approving it again changes nothing. With a deposit, the checkout
 * opens first, outside the transaction, so nothing changes while PayMongo is down; it is closed
 * again if the approval does not go through.
 */
export async function approveRequest(
  db: PrismaClient,
  organization: RequestOrganization,
  actorId: string,
  bookingId: string,
  /**
   * Opens the organization's online checkout (undefined when it cannot take payments now). Called
   * only for a waiting request with a deposit, so the stored key is not opened otherwise
   * (security review, 2026-12-08).
   */
  openCheckout: () => Promise<GuestCheckout | undefined>,
): Promise<{ booking: BookingDetail; changed: boolean }> {
  const before = await db.booking.findFirst({
    where: { id: bookingId, organizationId: organization.id },
    select: {
      isRequest: true,
      status: true,
      approvedAt: true,
      holdExpiresAt: true,
      depositAmount: true,
      reference: true,
      serviceName: true,
      departure: { select: { startsAt: true } },
    },
  });
  if (!before) throw new DomainError('NOT_FOUND', 'Booking not found');
  // Requests come from guests, who book tours and transfers only (ADR-0021 decision 4).
  const departure = onDeparture(before).departure;
  if (before.isRequest && before.approvedAt !== null) {
    return { booking: await loadDetail(db, organization, bookingId), changed: false };
  }
  refuseUnlessWaiting(before, new Date());
  if (before.depositAmount !== null) refuseTooLateToPay(departure.startsAt, new Date());

  let opened: Awaited<ReturnType<GuestCheckout['start']>> | null = null;
  const checkout =
    before.depositAmount !== null && organization.slug !== null ? await openCheckout() : undefined;
  if (before.depositAmount !== null) {
    if (!checkout || organization.slug === null) {
      throw new DomainError('CONFLICT', APPROVE_NEEDS_PAYMENTS_MESSAGE);
    }
    opened = await checkout.start({
      bookingId,
      reference: before.reference,
      amount: before.depositAmount,
      serviceName: before.serviceName,
      startsAt: departure.startsAt,
    });
  }
  const deposit =
    opened && checkout && before.depositAmount !== null
      ? { provider: checkout.provider, checkout: opened, amount: before.depositAmount }
      : null;

  let result: { booking: BookingDetail; changed: boolean };
  try {
    result = await db.$transaction(async (tx) => {
      const locked = await lockRequest(tx, organization.id, bookingId);
      if (!locked) throw new DomainError('NOT_FOUND', 'Booking not found');
      if (locked.isRequest && locked.approvedAt !== null) {
        return { booking: await loadDetail(tx, organization, bookingId), changed: false };
      }
      const now = new Date();
      refuseUnlessWaiting(locked, now);
      if (deposit) {
        refuseTooLateToPay(locked.startsAt, now);
        const payBy = requestPayBy(now, locked.startsAt);
        await tx.booking.update({
          where: { id: bookingId },
          data: { approvedAt: now, approvedById: actorId, holdExpiresAt: payBy },
        });
        await createDepositAttempt(tx, organization, bookingId, deposit, payBy);
      } else {
        await tx.booking.update({
          where: { id: bookingId },
          data: {
            status: 'CONFIRMED',
            approvedAt: now,
            approvedById: actorId,
            holdExpiresAt: null,
            statusChanges: {
              create: {
                fromStatus: 'PENDING',
                toStatus: 'CONFIRMED',
                reason: REQUEST_APPROVED_REASON,
                changedById: actorId,
              },
            },
          },
        });
      }
      return { booking: await loadDetail(tx, organization, bookingId), changed: true };
    });
  } catch (err) {
    // The commit may have succeeded with only its answer lost: then the checkout is the booking's.
    if (deposit && checkout) {
      const saved = await db.payment.count({
        where: { provider: deposit.provider, providerReference: deposit.checkout.id },
      });
      if (saved === 0) await checkout.abandon(deposit.checkout.id);
    }
    throw err;
  }
  // Approved by someone else meanwhile: this checkout is not needed.
  if (!result.changed && deposit && checkout) await checkout.abandon(deposit.checkout.id);
  return result;
}

/**
 * Declines a waiting request: CANCELLED, and its seats go back. Declining it again changes
 * nothing. The note is kept in the booking's history for the business, never sent to the guest.
 */
export async function declineRequest(
  db: PrismaClient,
  organization: BookingOrganization,
  actorId: string,
  bookingId: string,
  note: string | undefined,
): Promise<{ booking: BookingDetail; changed: boolean }> {
  return db.$transaction(async (tx) => {
    const locked = await lockRequest(tx, organization.id, bookingId);
    if (!locked) throw new DomainError('NOT_FOUND', 'Booking not found');
    if (!locked.isRequest) throw new DomainError('CONFLICT', NOT_A_REQUEST_MESSAGE);
    if (locked.status === 'CANCELLED' && locked.approvedAt === null) {
      return { booking: await loadDetail(tx, organization, bookingId), changed: false };
    }
    if (locked.approvedAt !== null && locked.status === 'PENDING') {
      throw new DomainError('CONFLICT', REQUEST_APPROVED_MESSAGE);
    }
    refuseUnlessWaiting(locked, new Date());
    const trimmed = note?.trim();
    await tx.booking.update({
      where: { id: bookingId },
      data: {
        status: 'CANCELLED',
        holdExpiresAt: null,
        statusChanges: {
          create: {
            fromStatus: 'PENDING',
            toStatus: 'CANCELLED',
            reason: trimmed ? `${REQUEST_DECLINED_REASON} ${trimmed}` : REQUEST_DECLINED_REASON,
            changedById: actorId,
          },
        },
      },
    });
    // A waiting request has no payment attempt: nothing else to close.
    await releaseSeats(tx, organization.id, locked);
    return { booking: await loadDetail(tx, organization, bookingId), changed: true };
  });
}
