import { describe, expect, it } from 'vitest';
import { paymentSummary } from '../src';

describe('paymentSummary', () => {
  const confirmed = { status: 'CONFIRMED' as const, totalAmount: 440000 };

  it.each([
    [0, 0, 'UNPAID', 440000],
    [100000, 0, 'PARTIAL', 340000],
    [440000, 0, 'PAID', 0],
    [500000, 0, 'OVERPAID', -60000],
    [500000, 60000, 'PAID', 0],
    [100000, 100000, 'UNPAID', 440000],
  ] as const)('paid %d, refunded %d: %s', (paid, refunded, status, balance) => {
    expect(paymentSummary(confirmed, paid, refunded)).toEqual({
      amountDue: 440000,
      paidAmount: paid,
      refundedAmount: refunded,
      balanceAmount: balance,
      status,
    });
  });

  it('charges nothing once cancelled or expired: what was paid is owed back', () => {
    expect(paymentSummary({ status: 'CANCELLED', totalAmount: 440000 }, 100000, 0)).toMatchObject({
      amountDue: 0,
      balanceAmount: -100000,
      status: 'OVERPAID',
    });
    expect(paymentSummary({ status: 'EXPIRED', totalAmount: 440000 }, 0, 0)).toMatchObject({
      amountDue: 0,
      status: 'PAID',
    });
  });

  it('treats a free booking as paid', () => {
    expect(paymentSummary({ status: 'CONFIRMED', totalAmount: 0 }, 0, 0).status).toBe('PAID');
  });

  it('keeps charging completed and no-show bookings', () => {
    expect(paymentSummary({ status: 'NO_SHOW', totalAmount: 1000 }, 0, 0).status).toBe('UNPAID');
  });
});
