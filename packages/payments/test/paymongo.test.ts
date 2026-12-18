import { describe, expect, it } from 'vitest';
import { createPayMongoClient, payMongoKeyMode } from '../src/paymongo';
import { GatewayError } from '../src/types';

const sk = 'sk_test_SECRETabcdefghijklmnop';
const pk = 'pk_test_PUBLICabcdefghijklmnop';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  redirect: RequestInit['redirect'];
}

function fakeFetch(respond: (call: Call) => { status: number; body?: unknown } | Error) {
  const calls: Call[] = [];
  const impl = ((url: string, init: RequestInit) => {
    const call: Call = {
      url,
      method: init.method ?? 'GET',
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
      redirect: init.redirect,
    };
    calls.push(call);
    const result = respond(call);
    if (result instanceof Error) return Promise.reject(result);
    return Promise.resolve(
      new Response(result.body === undefined ? '' : JSON.stringify(result.body), {
        status: result.status,
      }),
    );
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const client = (respond: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(respond);
  return {
    gateway: createPayMongoClient({ baseUrl: 'https://pm.test', fetch: f.impl }),
    calls: f.calls,
  };
};

async function errorOf(promise: Promise<unknown>): Promise<GatewayError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(GatewayError);
    expect((err as Error).message).not.toContain(sk);
    return err as GatewayError;
  }
  throw new Error('expected a GatewayError');
}

describe('payMongoKeyMode', () => {
  it.each([
    ['sk_test_x', 'TEST'],
    ['pk_test_x', 'TEST'],
    ['sk_live_x', 'LIVE'],
    ['pk_live_x', 'LIVE'],
    ['rk_live_x', null],
    ['sk_prod_x', null],
    ['', null],
  ] as const)('%j is %s', (key, mode) => {
    expect(payMongoKeyMode(key)).toBe(mode);
  });
});

describe('verifyKeys', () => {
  it('authenticates with the secret key as the Basic username', async () => {
    const { gateway, calls } = client(() => ({ status: 200, body: { data: [] } }));
    await gateway.verifyKeys({ publicKey: pk, secretKey: sk });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://pm.test/v1/webhooks?limit=1');
    expect(calls[0]!.headers.authorization).toBe(
      `Basic ${Buffer.from(`${sk}:`).toString('base64')}`,
    );
    // A redirect would carry the key to another address: refuse it.
    expect(calls[0]!.redirect).toBe('error');
  });

  it('refuses mismatched or wrong kinds of key before calling PayMongo', async () => {
    const { gateway, calls } = client(() => ({ status: 200, body: { data: [] } }));
    for (const keys of [
      { publicKey: 'pk_live_abc', secretKey: sk },
      { publicKey: sk, secretKey: sk },
      { publicKey: pk, secretKey: pk },
      { publicKey: pk, secretKey: 'sk_prod_abc' },
    ]) {
      expect((await errorOf(gateway.verifyKeys(keys))).kind).toBe('INVALID_KEYS');
    }
    expect(calls).toHaveLength(0);
  });

  it('maps a 401 to INVALID_KEYS, a 5xx and network errors to UNAVAILABLE', async () => {
    expect(
      (
        await errorOf(
          client(() => ({ status: 401 })).gateway.verifyKeys({ publicKey: pk, secretKey: sk }),
        )
      ).kind,
    ).toBe('INVALID_KEYS');
    expect(
      (
        await errorOf(
          client(() => ({ status: 502 })).gateway.verifyKeys({ publicKey: pk, secretKey: sk }),
        )
      ).kind,
    ).toBe('UNAVAILABLE');
    expect(
      (
        await errorOf(
          client(() => new TypeError(`fetch failed ${sk}`)).gateway.verifyKeys({
            publicKey: pk,
            secretKey: sk,
          }),
        )
      ).kind,
    ).toBe('UNAVAILABLE');
  });
});

describe('webhooks', () => {
  it('registers a webhook and returns its id and secret', async () => {
    const { gateway, calls } = client(() => ({
      status: 200,
      body: {
        data: {
          id: 'hook_123',
          type: 'webhook',
          attributes: { secret_key: 'whsk_abc', url: 'https://x.test/h', status: 'enabled' },
        },
      },
    }));
    const hook = await gateway.registerWebhook(sk, 'https://x.test/h', [
      'checkout_session.payment.paid',
    ]);
    expect(hook).toEqual({ id: 'hook_123', secret: 'whsk_abc' });
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.body).toEqual({
      data: { attributes: { url: 'https://x.test/h', events: ['checkout_session.payment.paid'] } },
    });
  });

  it('reports a refusal by its code only, and an unexpected answer as UNAVAILABLE', async () => {
    const refused = await errorOf(
      client(() => ({
        status: 400,
        body: { errors: [{ code: 'parameter_invalid', detail: `url ${sk} is not valid` }] },
      })).gateway.registerWebhook(sk, 'http://localhost/h', ['e']),
    );
    expect(refused.kind).toBe('REJECTED');
    expect(refused.providerCode).toBe('parameter_invalid');
    expect(refused.message).not.toContain('not valid');
    expect(
      (
        await errorOf(
          client(() => ({ status: 200, body: { data: {} } })).gateway.registerWebhook(sk, 'u', [
            'e',
          ]),
        )
      ).kind,
    ).toBe('UNAVAILABLE');
  });

  it('lists only enabled webhooks at the URL or under it', async () => {
    const hook = (id: string, url: string, status: string) => ({
      id,
      attributes: { secret_key: 'whsk', url, status },
    });
    const { gateway, calls } = client(() => ({
      status: 200,
      body: {
        data: [
          hook('a', 'https://x.test/h', 'enabled'),
          hook('b', 'https://x.test/h', 'disabled'),
          hook('c', 'https://x.test/other', 'enabled'),
          hook('d', 'https://x.test/h/token', 'enabled'),
          hook('e', 'https://x.test/h/token', 'disabled'),
          hook('f', 'https://x.test/hx', 'enabled'),
        ],
      },
    }));
    expect(await gateway.listWebhooks(sk, 'https://x.test/h')).toEqual(['a', 'd']);
    expect(calls[0]!.url).toBe('https://pm.test/v1/webhooks?limit=100');
  });

  it('disables a webhook; one already gone is fine, an outage is not', async () => {
    const ok = client(() => ({ status: 200, body: {} }));
    await ok.gateway.disableWebhook(sk, 'hook_1');
    expect(ok.calls[0]!.url).toBe('https://pm.test/v1/webhooks/hook_1/disable');
    await client(() => ({
      status: 404,
      body: { errors: [{ code: 'resource_not_found' }] },
    })).gateway.disableWebhook(sk, 'hook_1');
    expect(
      (await errorOf(client(() => ({ status: 503 })).gateway.disableWebhook(sk, 'hook_1'))).kind,
    ).toBe('UNAVAILABLE');
  });
});

describe('checkout sessions', () => {
  const request = {
    amount: 45000,
    currency: 'PHP',
    name: 'Deposit: Tour A',
    description: 'Booking ABCD2345',
    referenceNumber: 'ABCD2345',
    successUrl: 'https://agova.test/b/x/bookings/ABCD2345?t=tok',
    cancelUrl: 'https://agova.test/b/x/bookings/ABCD2345?t=tok',
    metadata: { bookingId: 'b1', organizationId: 'o1' },
  };

  it('creates one with the deposit as its only line and returns its id and page', async () => {
    const { gateway, calls } = client(() => ({
      status: 200,
      body: {
        data: {
          id: 'cs_123',
          type: 'checkout_session',
          attributes: { checkout_url: 'https://checkout.paymongo.com/cs_123_client#abc' },
        },
      },
    }));
    expect(await gateway.createCheckout(sk, request)).toEqual({
      id: 'cs_123',
      url: 'https://checkout.paymongo.com/cs_123_client#abc',
    });
    expect(calls[0]!.url).toBe('https://pm.test/v1/checkout_sessions');
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.body).toEqual({
      data: {
        attributes: {
          line_items: [{ amount: 45000, currency: 'PHP', name: 'Deposit: Tour A', quantity: 1 }],
          payment_method_types: ['card', 'gcash', 'paymaya', 'qrph'],
          description: 'Booking ABCD2345',
          reference_number: 'ABCD2345',
          success_url: request.successUrl,
          cancel_url: request.cancelUrl,
          metadata: { bookingId: 'b1', organizationId: 'o1' },
          send_email_receipt: false,
          show_description: true,
          show_line_items: true,
        },
      },
    });
  });

  it('treats a non-https checkout page or a missing id as an unexpected answer', async () => {
    for (const data of [
      { id: 'cs_1', attributes: { checkout_url: 'http://checkout.paymongo.com/x' } },
      { id: 'cs_1', attributes: { checkout_url: 'javascript:alert(1)' } },
      { attributes: { checkout_url: 'https://checkout.paymongo.com/x' } },
    ]) {
      const err = await errorOf(
        client(() => ({ status: 200, body: { data } })).gateway.createCheckout(sk, request),
      );
      expect(err.kind).toBe('UNAVAILABLE');
    }
  });

  it('expires one, and reports a refusal (paid or already expired) as REJECTED', async () => {
    const ok = client(() => ({ status: 200, body: { data: {} } }));
    await ok.gateway.expireCheckout(sk, 'cs_1');
    expect(ok.calls[0]!.url).toBe('https://pm.test/v1/checkout_sessions/cs_1/expire');
    expect(ok.calls[0]!.method).toBe('POST');
    const refused = await errorOf(
      client(() => ({
        status: 400,
        body: { errors: [{ code: 'resource_failed_state' }] },
      })).gateway.expireCheckout(sk, 'cs_1'),
    );
    expect(refused.kind).toBe('REJECTED');
  });

  it('reads one: its paid payment, or none', async () => {
    const session = (payments: unknown[], id = 'cs_1') => ({
      data: { id, type: 'checkout_session', attributes: { status: 'active', payments } },
    });
    const paid = client(() => ({
      status: 200,
      body: session([
        {
          id: 'pay_1',
          attributes: {
            amount: 90000,
            currency: 'PHP',
            status: 'paid',
            paid_at: 1765000000,
            source: { type: 'card' },
          },
        },
      ]),
    }));
    expect(await paid.gateway.getCheckout(sk, 'cs_1')).toEqual({
      checkoutId: 'cs_1',
      state: 'ACTIVE',
      payment: {
        id: 'pay_1',
        amount: 90000,
        currency: 'PHP',
        paidAt: new Date(1765000000 * 1000),
        method: 'CARD',
      },
    });
    expect(paid.calls[0]!.url).toBe('https://pm.test/v1/checkout_sessions/cs_1');
    expect(paid.calls[0]!.method).toBe('GET');
    const unpaid = client(() => ({ status: 200, body: session([]) }));
    expect(await unpaid.gateway.getCheckout(sk, 'cs_1')).toEqual({
      checkoutId: 'cs_1',
      state: 'ACTIVE',
      payment: null,
    });
    const expired = client(() => ({
      status: 200,
      body: { data: { id: 'cs_1', attributes: { status: 'expired', payments: [] } } },
    }));
    expect((await expired.gateway.getCheckout(sk, 'cs_1')).state).toBe('EXPIRED');
    // Another session's answer, or none, is not trusted.
    for (const body of [session([], 'cs_2'), { data: null }, {}]) {
      const err = await errorOf(
        client(() => ({ status: 200, body })).gateway.getCheckout(sk, 'cs_1'),
      );
      expect(err.kind).toBe('UNAVAILABLE');
    }
  });
});
