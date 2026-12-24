import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { CHECKOUT_ORIGIN, PAYMONGO_PORT } from './settings';

/**
 * Answers the PayMongo calls the API makes (packages/payments/src/paymongo.ts) and sends signed
 * webhooks, so a deposit can be paid without the internet. It proves Kumpas's side only: the
 * shapes follow the adapter, and unlike PayMongo it accepts a return address that is not https,
 * because the tests run on localhost. A real test payment stays a manual check (docs/paymongo.md).
 *
 * Accounts are told apart by their secret key, as at PayMongo. The tests steer it through
 * `/stand-in/...` (tests/paymongo.ts).
 */

interface Webhook {
  id: string;
  url: string;
  secret: string;
  status: 'enabled' | 'disabled';
}

interface Checkout {
  id: string;
  account: string;
  status: 'active' | 'expired';
  amount: number;
  currency: string;
  successUrl: string;
  cancelUrl: string;
  payment: { id: string; paidAt: number } | null;
}

interface CheckoutBody {
  line_items: { amount: number; currency: string; quantity: number }[];
  success_url: string;
  cancel_url: string;
}

const id = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? {} : JSON.parse(text);
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

const refuse = (res: ServerResponse, status: number, code: string) =>
  send(res, status, { errors: [{ code, detail: 'Refused by the stand-in.' }] });

const webhookJson = (w: Webhook) => ({
  id: w.id,
  type: 'webhook',
  attributes: { url: w.url, secret_key: w.secret, status: w.status, livemode: false },
});

const checkoutJson = (c: Checkout) => ({
  id: c.id,
  type: 'checkout_session',
  attributes: {
    status: c.status,
    checkout_url: `${CHECKOUT_ORIGIN}/${c.id}`,
    payments: c.payment
      ? [
          {
            id: c.payment.id,
            type: 'payment',
            attributes: {
              amount: c.amount,
              currency: c.currency,
              status: 'paid',
              paid_at: c.payment.paidAt,
              source: { type: 'gcash' },
            },
          },
        ]
      : [],
  },
});

/** Sends the paid event as PayMongo does. `forged` signs it with a secret PayMongo never gave. */
async function deliver(webhook: Webhook, checkout: Checkout, forged: boolean): Promise<number> {
  const body = JSON.stringify({
    data: {
      id: id('evt'),
      type: 'event',
      attributes: {
        type: 'checkout_session.payment.paid',
        livemode: false,
        data: checkoutJson(checkout),
      },
    },
  });
  const time = Math.floor(Date.now() / 1000);
  const secret = forged ? 'whsk_not_the_real_one' : webhook.secret;
  const signature = createHmac('sha256', secret).update(`${time}.${body}`).digest('hex');
  const res = await fetch(webhook.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'paymongo-signature': `t=${time},te=${signature},li=`,
    },
    body,
  });
  return res.status;
}

export async function startPayMongoStandIn(): Promise<Server> {
  const webhooks = new Map<string, Webhook[]>();
  const checkouts = new Map<string, Checkout>();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const { pathname } = new URL(req.url ?? '/', 'http://stand-in');
    const route = `${req.method} ${pathname}`;

    // The tests' own controls.
    const control = /^POST \/stand-in\/checkouts\/(\w+)\/(pay|webhook)$/.exec(route);
    if (control) {
      const checkout = checkouts.get(control[1]!);
      if (!checkout) return refuse(res, 404, 'resource_not_found');
      if (control[2] === 'pay') {
        checkout.payment = { id: id('pay'), paidAt: Math.floor(Date.now() / 1000) };
        return send(res, 200, {});
      }
      const { forged } = (await readJson(req)) as { forged: boolean };
      const webhook = webhooks.get(checkout.account)?.find((w) => w.status === 'enabled');
      if (!webhook) return refuse(res, 409, 'no_webhook');
      return send(res, 200, { status: await deliver(webhook, checkout, forged) });
    }
    const shown = /^GET \/stand-in\/checkouts\/(\w+)$/.exec(route);
    if (shown) {
      const checkout = checkouts.get(shown[1]!);
      return checkout ? send(res, 200, checkout) : refuse(res, 404, 'resource_not_found');
    }

    // PayMongo's API. The secret key is the user name.
    const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const account = Buffer.from(basic, 'base64').toString('utf8').replace(/:$/, '');
    if (!account.startsWith('sk_test_')) return refuse(res, 401, 'authentication_invalid');
    const mine = webhooks.get(account) ?? [];

    if (route === 'GET /v1/webhooks') return send(res, 200, { data: mine.map(webhookJson) });
    if (route === 'POST /v1/webhooks') {
      const body = (await readJson(req)) as { data: { attributes: { url: string } } };
      const { url } = body.data.attributes;
      // One webhook per address, disabled ones included, as PayMongo.
      if (mine.some((w) => w.url === url)) return refuse(res, 400, 'resource_exists');
      const webhook: Webhook = {
        id: id('hook'),
        url,
        secret: `whsk_${randomBytes(16).toString('hex')}`,
        status: 'enabled',
      };
      webhooks.set(account, [...mine, webhook]);
      return send(res, 200, { data: webhookJson(webhook) });
    }
    const disable = /^POST \/v1\/webhooks\/(\w+)\/disable$/.exec(route);
    if (disable) {
      const webhook = mine.find((w) => w.id === disable[1]);
      if (!webhook) return refuse(res, 404, 'resource_not_found');
      webhook.status = 'disabled';
      return send(res, 200, { data: webhookJson(webhook) });
    }

    if (route === 'POST /v1/checkout_sessions') {
      const body = (await readJson(req)) as { data: { attributes: CheckoutBody } };
      const { line_items: items, success_url, cancel_url } = body.data.attributes;
      const checkout: Checkout = {
        id: id('cs'),
        account,
        status: 'active',
        amount: items.reduce((sum, item) => sum + item.amount * item.quantity, 0),
        currency: items[0]?.currency ?? 'PHP',
        successUrl: success_url,
        cancelUrl: cancel_url,
        payment: null,
      };
      checkouts.set(checkout.id, checkout);
      return send(res, 200, { data: checkoutJson(checkout) });
    }
    const session = /^(GET|POST) \/v1\/checkout_sessions\/(\w+)(\/expire)?$/.exec(route);
    if (session) {
      const checkout = checkouts.get(session[2]!);
      // Another account's checkout does not exist for this key.
      if (!checkout || checkout.account !== account) {
        return refuse(res, 404, 'resource_not_found');
      }
      if (session[1] === 'POST' && session[3]) checkout.status = 'expired';
      return send(res, 200, { data: checkoutJson(checkout) });
    }
    return refuse(res, 404, 'resource_not_found');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      console.error('PayMongo stand-in:', err);
      refuse(res, 500, 'stand_in_failed');
    });
  });
  server.listen(PAYMONGO_PORT, '127.0.0.1');
  await once(server, 'listening');
  return server;
}
