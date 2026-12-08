import type { GuestBooking } from '@agova/validation';

// A guest's request on their booking page (ADR-0004 decision 3). Display only: the API decides
// every state.

export type RequestState =
  | { kind: 'waiting'; replyBy: string | null }
  | { kind: 'approved' }
  | { kind: 'declined' }
  | { kind: 'unanswered' }
  | { kind: 'none' };

/**
 * - waiting: sent, the business has not answered;
 * - approved: approved, the deposit still to pay (the deposit section says how);
 * - declined: declined (or cancelled) before an answer;
 * - unanswered: expired because the business did not answer in time;
 * - none: not a request, or one now confirmed, cancelled or expired after approval, which reads
 *   like any booking.
 */
export function requestState(booking: Pick<GuestBooking, 'status' | 'request'>): RequestState {
  const { request, status } = booking;
  if (!request) return { kind: 'none' };
  if (!request.approved) {
    if (status === 'PENDING') return { kind: 'waiting', replyBy: request.replyBy };
    if (status === 'CANCELLED') return { kind: 'declined' };
    if (status === 'EXPIRED') return { kind: 'unanswered' };
    return { kind: 'none' };
  }
  return status === 'PENDING' ? { kind: 'approved' } : { kind: 'none' };
}
