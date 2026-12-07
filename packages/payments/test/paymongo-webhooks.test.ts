import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parsePayMongoEvent, verifyPayMongoSignature } from '../src/paymongo-webhooks';

const secret = 'whsk_test_secret_value';
const body = Buffer.from('{"data":{"id":"evt_1"}}');
const hex = (...parts: (string | Buffer)[]) => {
  const mac = createHmac('sha256', secret);
  for (const p of parts) mac.update(p);
  return mac.digest('hex');
};

describe('verifyPayMongoSignature', () => {
  it('accepts the timestamped form, comparing te in test mode and li in live mode', () => {
    const sig = hex('1700000000.', body);
    const other = 'f'.repeat(64);
    expect(verifyPayMongoSignature(`t=1700000000,te=${sig},li=`, body, secret, 'TEST')).toBe(true);
    expect(verifyPayMongoSignature(`t=1700000000,te=${sig},li=`, body, secret, 'LIVE')).toBe(false);
    expect(
      verifyPayMongoSignature(`t=1700000000,te=${other},li=${sig}`, body, secret, 'LIVE'),
    ).toBe(true);
    expect(
      verifyPayMongoSignature(` t=1700000000, te=${sig.toUpperCase()} `, body, secret, 'TEST'),
    ).toBe(true);
  });

  it('accepts a bare hex signature of the raw body', () => {
    expect(verifyPayMongoSignature(hex(body), body, secret, 'TEST')).toBe(true);
    expect(verifyPayMongoSignature(hex(body), body, secret, 'LIVE')).toBe(true);
  });

  it('refuses another body, secret, timestamp or a malformed header', () => {
    const sig = hex('1700000000.', body);
    const bad = [
      `t=1700000001,te=${sig}`,
      `t=1700000000,te=${sig.slice(0, 63)}`,
      `te=${sig}`,
      `t=abc,te=${sig}`,
      `t=1700000000,t=1700000000,te=${sig}`,
      `t=1700000000,te=${sig},garbage`,
      hex(Buffer.from('other')),
      '',
      'x'.repeat(2000),
      // Signed correctly over what a missing or non-numeric timestamp would read as.
      `te=${hex('undefined.', body)}`,
      `t=abc,te=${hex('abc.', body)}`,
      `t=,te=${hex('.', body)}`,
      // A valid signature padded past the length cap.
      `${' '.repeat(1000)}${hex(body)}`,
    ];
    for (const header of bad)
      expect(verifyPayMongoSignature(header, body, secret, 'TEST')).toBe(false);
    expect(verifyPayMongoSignature(undefined, body, secret, 'TEST')).toBe(false);
    expect(
      verifyPayMongoSignature(hex(body), Buffer.from('{"data":{"id":"evt_2"}}'), secret, 'TEST'),
    ).toBe(false);
    expect(verifyPayMongoSignature(hex(body), body, 'whsk_other', 'TEST')).toBe(false);
  });
});

function paidEvent(payments: unknown[], type = 'checkout_session.payment.paid') {
  return {
    data: {
      id: 'evt_123',
      type: 'event',
      attributes: {
        type,
        livemode: false,
        data: { id: 'cs_abc', type: 'checkout_session', attributes: { payments } },
      },
    },
  };
}
const payment = (status: string, source = 'gcash') => ({
  id: 'pay_1',
  type: 'payment',
  attributes: {
    amount: 45000,
    currency: 'php',
    status,
    paid_at: 1700000000,
    source: { type: source },
  },
});

describe('parsePayMongoEvent', () => {
  it('reads a paid checkout: session id and its paid payment', () => {
    expect(parsePayMongoEvent(paidEvent([payment('failed'), payment('paid')]))).toEqual({
      id: 'evt_123',
      type: 'checkout_session.payment.paid',
      livemode: false,
      paidCheckout: {
        checkoutId: 'cs_abc',
        state: 'OTHER',
        payment: {
          id: 'pay_1',
          amount: 45000,
          currency: 'PHP',
          paidAt: new Date(1700000000 * 1000),
          method: 'GCASH',
        },
      },
    });
  });

  it.each([
    ['card', 'CARD'],
    ['paymaya', 'MAYA'],
    ['dob', 'BANK_TRANSFER'],
    ['qrph', 'OTHER'],
    ['something_new', 'OTHER'],
  ])('maps source %s to %s', (source, method) => {
    expect(
      parsePayMongoEvent(paidEvent([payment('paid', source)]))?.paidCheckout?.payment?.method,
    ).toBe(method);
  });

  it('gives no payment when none is paid, and no checkout for other events', () => {
    expect(parsePayMongoEvent(paidEvent([payment('pending')]))?.paidCheckout?.payment).toBeNull();
    expect(parsePayMongoEvent(paidEvent([], 'payment.failed'))?.paidCheckout).toBeNull();
  });

  it('refuses anything without the event shape', () => {
    for (const json of [
      null,
      {},
      { data: {} },
      { data: { id: 'evt', attributes: { type: 'x' } } },
      // A paid-checkout event that does not name its session cannot be applied.
      {
        data: { id: 'evt', attributes: { type: 'checkout_session.payment.paid', livemode: false } },
      },
      {
        data: {
          id: 'evt',
          attributes: { type: 'checkout_session.payment.paid', livemode: false, data: { id: 7 } },
        },
      },
    ]) {
      expect(parsePayMongoEvent(json)).toBeNull();
    }
  });

  it('reads past fields and payment entries it does not need', () => {
    const odd = { id: 'p_bad', attributes: { amount: -1, currency: 'PHP', status: 'paid' } };
    const good = {
      ...payment('paid'),
      attributes: { ...payment('paid').attributes, paid_at: '2026-12-07', source: 'gcash' },
    };
    const event = parsePayMongoEvent(paidEvent([odd, 'junk', good]));
    expect(event?.paidCheckout?.payment).toMatchObject({
      id: good.id,
      amount: good.attributes.amount,
      paidAt: null,
      method: 'OTHER',
    });
    expect(parsePayMongoEvent(paidEvent([odd]))?.paidCheckout).toEqual({
      checkoutId: 'cs_abc',
      state: 'OTHER',
      payment: null,
    });
    // Other event types: whatever their data, only id, type and mode matter.
    expect(
      parsePayMongoEvent({
        data: { id: 'evt_9', attributes: { type: 'payment.paid', livemode: true, data: 'x' } },
      }),
    ).toEqual({ id: 'evt_9', type: 'payment.paid', livemode: true, paidCheckout: null });
  });
});
