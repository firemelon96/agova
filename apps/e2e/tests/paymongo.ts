import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { CHECKOUT_ORIGIN, PAYMONGO_ORIGIN, WEB_ORIGIN } from '../setup/settings';
import { expect } from './fixtures';

/** Made-up test keys, new for each business: the stand-in tells accounts apart by them. */
export function madeUpKeys() {
  const key = () => randomBytes(12).toString('hex');
  return { publicKey: `pk_test_${key()}`, secretKey: `sk_test_${key()}` };
}

/** Connects PayMongo through the API, as the signed-in owner. */
export async function connectPayMongo(page: Page, organizationId: string) {
  const res = await page.request.put(`/api/v1/organizations/${organizationId}/payment-gateway`, {
    data: madeUpKeys(),
    headers: { origin: WEB_ORIGIN },
  });
  expect(res.ok(), `Connecting PayMongo: ${res.status()} ${await res.text()}`).toBe(true);
}

async function control(path: string, body: object = {}): Promise<unknown> {
  const res = await fetch(`${PAYMONGO_ORIGIN}/stand-in/checkouts/${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`The PayMongo stand-in answered ${res.status}.`);
  return res.json();
}

/**
 * Shows the payment page in place of PayMongo's. The app only sends guests to an https page, so
 * the browser's request for it is answered here, without a certificate or the internet. In every
 * tab of the visitor: the widget opens it in a new one.
 */
export async function servePaymentPage(page: Page) {
  await page.context().route(`${CHECKOUT_ORIGIN}/**`, async (route) => {
    const [, checkoutId = '', action] = new URL(route.request().url()).pathname.split('/');
    const res = await fetch(`${PAYMONGO_ORIGIN}/stand-in/checkouts/${checkoutId}`);
    const checkout = (await res.json()) as {
      amount: number;
      successUrl: string;
      cancelUrl: string;
    };
    const html = (body: string) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><title>Payment page</title><link rel="icon" href="data:,">${body}`,
      });
    const link = (url: string) => url.replaceAll('&', '&amp;');
    if (action === 'pay') {
      await control(`${checkoutId}/pay`);
      // Paid: PayMongo sends the guest back by itself.
      return html(`<meta http-equiv="refresh" content="0;url=${link(checkout.successUrl)}">`);
    }
    return html(
      `<h1>Pay PHP ${(checkout.amount / 100).toFixed(2)}</h1>
       <a href="/${checkoutId}/pay">Pay</a> <a href="${link(checkout.cancelUrl)}">Cancel</a>`,
    );
  });
}

/** The checkout the payment page is showing. */
export function checkoutIdOf(page: Page): string {
  expect(page.url()).toContain(CHECKOUT_ORIGIN);
  return new URL(page.url()).pathname.slice(1);
}

/** Sends the paid webhook and returns the API's answer; `forged` signs it with a wrong secret. */
export async function sendWebhook(checkoutId: string, { forged = false } = {}): Promise<number> {
  return ((await control(`${checkoutId}/webhook`, { forged })) as { status: number }).status;
}
