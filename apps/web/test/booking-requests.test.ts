import { describe, expect, it } from 'vitest';
import { requestState } from '../src/lib/booking-requests';

// A guest's request on their booking page (ADR-0004 decision 3).
describe('requestState', () => {
  const waiting = { approved: false, replyBy: '2026-12-08T01:00:00.000Z' };
  const approved = { approved: true, replyBy: null };

  it('tells the states of a request apart', () => {
    expect(requestState({ status: 'PENDING', request: waiting })).toEqual({
      kind: 'waiting',
      replyBy: waiting.replyBy,
    });
    expect(requestState({ status: 'CANCELLED', request: waiting }).kind).toBe('declined');
    expect(requestState({ status: 'EXPIRED', request: waiting }).kind).toBe('unanswered');
    expect(requestState({ status: 'PENDING', request: approved }).kind).toBe('approved');
  });

  it('reads like any booking once confirmed or ended after approval, or when not a request', () => {
    expect(requestState({ status: 'CONFIRMED', request: approved }).kind).toBe('none');
    expect(requestState({ status: 'EXPIRED', request: approved }).kind).toBe('none');
    expect(requestState({ status: 'CANCELLED', request: approved }).kind).toBe('none');
    expect(requestState({ status: 'PENDING', request: null }).kind).toBe('none');
  });
});
