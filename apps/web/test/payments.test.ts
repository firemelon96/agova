import { describe, expect, it } from 'vitest';
import {
  depositState,
  gatewayOwnerNotice,
  getGateway,
  onlinePaymentStatus,
  safePayUrl,
} from '../src/lib/payments';

const BASE = 'http://api.test';
const COOKIE = 'better-auth.session_token=abc.def';
const ORG_ID = '019a0000-0000-7000-8000-000000000001';
const url = `${BASE}/api/v1/organizations/${ORG_ID}/payment-gateway`;

function respondWith(status: number, body: unknown): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(url);
    expect(new Headers(init?.headers).get('cookie')).toBe(COOKIE);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

describe('getGateway', () => {
  const gateway = {
    provider: 'PAYMONGO',
    mode: 'TEST',
    publicKey: 'pk_test_abcdefgh',
    secretKeyLast4: 'wxyz',
    connectedAt: '2026-12-07T01:00:00.000Z',
    connectedBy: { id: 'u1', name: 'Ana' },
  };

  it('reads the connected account', async () => {
    expect(
      await getGateway(
        BASE,
        COOKIE,
        ORG_ID,
        respondWith(200, {
          gateway,
          available: true,
          testKeysAllowed: false,
          connectedByYou: true,
        }),
      ),
    ).toEqual({
      state: 'ok',
      gateway,
      available: true,
      testKeysAllowed: false,
      connectedByYou: true,
    });
  });

  it('maps refusals and failures', async () => {
    expect(await getGateway(BASE, null, ORG_ID)).toEqual({ state: 'signed-out' });
    for (const [status, state] of [
      [401, 'signed-out'],
      [403, 'forbidden'],
      [404, 'not-found'],
      [500, 'unavailable'],
    ] as const) {
      expect(await getGateway(BASE, COOKIE, ORG_ID, respondWith(status, {}))).toEqual({ state });
    }
    expect(
      await getGateway(BASE, COOKIE, ORG_ID, respondWith(200, { gateway: { secretKey: 'x' } })),
    ).toEqual({ state: 'unavailable' });
    const offline: typeof fetch = () => Promise.reject(new Error('down'));
    expect(await getGateway(BASE, COOKIE, ORG_ID, offline)).toEqual({ state: 'unavailable' });
  });
});

describe('gatewayOwnerNotice', () => {
  const gateway = {
    provider: 'PAYMONGO' as const,
    mode: 'LIVE' as const,
    publicKey: 'pk_live_abcdefgh',
    secretKeyLast4: 'wxyz',
    connectedAt: '2026-12-07T01:00:00.000Z',
    connectedBy: { id: 'u1', name: 'Ana' },
  };

  it('warns the owner when someone else connected the account', () => {
    expect(gatewayOwnerNotice({ gateway, connectedByYou: false })).toBe(
      'PayMongo was connected by Ana, not you. Online deposits go to their PayMongo account until you replace the keys with your own or disconnect.',
    );
    expect(
      gatewayOwnerNotice({ gateway: { ...gateway, connectedBy: null }, connectedByYou: false }),
    ).toContain('connected by someone who is no longer in Kumpas');
  });

  it('says nothing when the owner connected it, or nothing is connected', () => {
    expect(gatewayOwnerNotice({ gateway, connectedByYou: true })).toBeNull();
    expect(gatewayOwnerNotice({ gateway: null, connectedByYou: false })).toBeNull();
  });
});

describe('onlinePaymentStatus', () => {
  it('labels gateway attempts only', () => {
    expect(onlinePaymentStatus({ provider: 'MANUAL', status: 'SUCCEEDED' })).toBeNull();
    expect(onlinePaymentStatus({ provider: 'PAYMONGO', status: 'SUCCEEDED' })?.label).toBe(
      'Paid online',
    );
    expect(onlinePaymentStatus({ provider: 'PAYMONGO', status: 'PENDING' })?.label).toBe(
      'Waiting for payment',
    );
    expect(onlinePaymentStatus({ provider: 'PAYMONGO', status: 'EXPIRED' })?.label).toBe(
      'Not paid in time',
    );
  });
});

describe('depositState', () => {
  const deposit = {
    amount: 90000,
    paid: false,
    payUrl: 'https://checkout.paymongo.com/cs_1',
    holdExpiresAt: '2026-12-07T01:15:00.000Z',
  };

  it('asks a pending guest to pay while the hold lasts', () => {
    expect(depositState({ status: 'PENDING', deposit })).toEqual({
      kind: 'to-pay',
      amount: 90000,
      payUrl: deposit.payUrl,
      holdExpiresAt: deposit.holdExpiresAt,
    });
  });

  it('says confirming when pending without a page to pay on', () => {
    expect(depositState({ status: 'PENDING', deposit: { ...deposit, payUrl: null } })).toEqual({
      kind: 'confirming',
      amount: 90000,
      payUrl: null,
    });
  });

  it('says confirming for a guest back from PayMongo, until the webhook confirms', () => {
    // Still offered, for a guest who came back without finishing.
    expect(depositState({ status: 'PENDING', deposit }, true)).toEqual({
      kind: 'confirming',
      amount: 90000,
      payUrl: deposit.payUrl,
    });
    expect(
      depositState({ status: 'CONFIRMED', deposit: { ...deposit, paid: true } }, true).kind,
    ).toBe('paid');
  });

  it('distinguishes paid, owed back, expired and none', () => {
    const paid = { ...deposit, paid: true, payUrl: null };
    expect(depositState({ status: 'CONFIRMED', deposit: paid }).kind).toBe('paid');
    expect(depositState({ status: 'CANCELLED', deposit: paid }).kind).toBe('refund-due');
    expect(depositState({ status: 'EXPIRED', deposit: paid }).kind).toBe('refund-due');
    expect(depositState({ status: 'EXPIRED', deposit: { ...deposit, payUrl: null } }).kind).toBe(
      'expired',
    );
    expect(depositState({ status: 'CANCELLED', deposit }).kind).toBe('none');
    expect(depositState({ status: 'CONFIRMED', deposit: null }).kind).toBe('none');
  });
});

describe('safePayUrl', () => {
  it('keeps https pages only', () => {
    expect(safePayUrl('https://checkout.paymongo.com/cs_1')).toBe(
      'https://checkout.paymongo.com/cs_1',
    );
    for (const bad of [
      'javascript:alert(1)',
      'http://checkout.paymongo.com/x',
      'data:text/html,x',
      'nope',
      '',
      null,
      undefined,
    ]) {
      expect(safePayUrl(bad)).toBeNull();
    }
    expect(
      depositState({
        status: 'PENDING',
        deposit: { amount: 1, paid: false, payUrl: 'javascript:alert(1)', holdExpiresAt: null },
      }).kind,
    ).toBe('confirming');
  });
});

describe('depositState for a request (ADR-0004 decision 3)', () => {
  const deposit = { amount: 90000, paid: false, payUrl: null, holdExpiresAt: null };
  const waiting = { approved: false, replyBy: '2026-12-08T01:00:00.000Z' };

  it('asks for nothing, and says nothing was missed, until the request is approved', () => {
    expect(depositState({ status: 'PENDING', deposit, request: waiting }).kind).toBe('none');
    expect(depositState({ status: 'EXPIRED', deposit, request: waiting }).kind).toBe('none');
    expect(depositState({ status: 'CANCELLED', deposit, request: waiting }).kind).toBe('none');
  });

  it('asks for the deposit once approved', () => {
    const payUrl = 'https://checkout.paymongo.com/cs_2';
    expect(
      depositState({
        status: 'PENDING',
        deposit: { ...deposit, payUrl, holdExpiresAt: '2026-12-09T01:00:00.000Z' },
        request: { approved: true, replyBy: null },
      }).kind,
    ).toBe('to-pay');
  });
});
