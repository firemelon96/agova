import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FrameLocator, Page } from '@playwright/test';
import { createBusiness } from '../setup/business';
import { WEB_ORIGIN } from '../setup/settings';
import { asOwner, dateIn, publishTour, publishTransfer } from './actions';
import { expect, test as base } from './fixtures';
import { checkoutIdOf, connectPayMongo, sendWebhook, servePaymentPage } from './paymongo';

// What website builders do to the pasted code (docs/booking-widget.md). These imitate the
// builders; they are not the builders themselves.

/** What Wix is reported to allow the code pasted in its "Embed HTML" block. */
const SANDBOX = 'allow-same-origin allow-forms allow-popups allow-scripts allow-pointer-lock';

const LOADER = readFileSync(new URL('../../web/public/embed.js', import.meta.url), 'utf8');
const SCRIPT = `<script src="${WEB_ORIGIN}/embed.js" async></script>`;
const link = (href: string) => `<a href="${href}" target="_blank" data-kumpas-book>Book now</a>`;
const html = (body: string) =>
  `<!doctype html><title>Island site</title><link rel="icon" href="data:,">
  <meta name="viewport" content="width=device-width">${body}`;
/** A builder's block: the pasted code runs in a small, restricted frame of its own. */
const block = (src: string, height = 80) =>
  html(`<h1>Island site</h1>
  <iframe title="Block" sandbox="${SANDBOX}" src="${src}" style="width:100%;height:${height}px;border:0"></iframe>`);

type Site = { url: string; pages: Record<string, string> };
const test = base.extend<{ site: Site }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the braces
  site: async ({}, use) => {
    const site: Site = { url: '', pages: {} };
    const server = createServer((req, res) => {
      const body = site.pages[req.url ?? ''];
      const type = req.url?.endsWith('.js') ? 'text/javascript' : 'text/html';
      res.writeHead(body === undefined ? 404 : 200, { 'content-type': `${type}; charset=utf-8` });
      res.end(body);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    site.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await use(site);
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  },
});

// At a phone's screen density, Chrome on a desktop lays out a frame from another site too small.
test.use({ deviceScaleFactor: 1 });

async function bookTransfer(where: Page | FrameLocator) {
  await where.getByTestId('public-departures').getByRole('link').click();
  await where.getByLabel('Pick up in Puerto Princesa').fill('Bayside Inn');
  await where.getByLabel('Full name').fill('Ana Cruz');
  await where.getByLabel('Mobile number').fill('0917 123 4567');
  await where.getByRole('button', { name: 'Book now' }).click();
  await expect(where.getByTestId('booking-status')).toHaveText('Confirmed');
}

async function transfer(staffPage: Page, name: string) {
  const business = await createBusiness(name);
  const organizationId = await asOwner(staffPage, business);
  const date = dateIn(3).iso;
  const id = await publishTransfer(staffPage, organizationId, 'Van to El Nido', { date });
  return `/b/${business.slug}/services/${id}?date=${date}`;
}

test('code pasted in a builder’s small frame opens the booking page in a new tab', async ({
  page,
  staffPage,
  site,
}) => {
  const trip = WEB_ORIGIN + (await transfer(staffPage, 'Frame Vans'));
  site.pages = {
    '/': block('/code'),
    // As pasted before the button opened a new tab by itself.
    '/code': html(SCRIPT + link(trip).replace(' target="_blank"', '')),
    '/stripped': block('/stripped-code'),
    '/stripped-code': html(link(trip)),
  };

  await page.goto(site.url);
  const code = page.frame({ url: `${site.url}/code` })!;
  await code.waitForFunction(() => 'KumpasEmbed' in window);
  const [tab] = await Promise.all([
    page.waitForEvent('popup', { timeout: 10_000 }),
    code.getByRole('link', { name: 'Book now' }).click(),
  ]);
  expect(tab.url()).toBe(trip);
  await bookTransfer(tab);
  await expect(code.locator('[data-kumpas-widget]')).toHaveCount(0);

  // The builder removed the script: the button alone still opens the page.
  await page.goto(`${site.url}/stripped`);
  const [plain] = await Promise.all([
    page.waitForEvent('popup', { timeout: 10_000 }),
    page.frameLocator('iframe').getByRole('link', { name: 'Book now' }).click(),
  ]);
  await expect(plain.getByRole('heading', { name: 'Van to El Nido' })).toBeVisible();
});

test('a booking page placed in the website by its address takes a booking and a deposit', async ({
  page,
  staffPage,
  site,
}) => {
  const business = await createBusiness('Placed Tours');
  const organizationId = await asOwner(staffPage, business);
  await connectPayMongo(staffPage, organizationId);
  const id = await publishTour(staffPage, organizationId, 'Island hopping', { depositPercent: 50 });
  await servePaymentPage(page);
  const trip = `/b/${business.slug}/services/${id}?date=${dateIn(3).iso}`;
  site.pages = { '/': block(`${WEB_ORIGIN}/embed${trip}`, 700) };

  await page.goto(site.url);
  const placed = page.frameLocator('iframe');
  await placed.getByTestId('public-departures').getByRole('link').click();
  await placed.getByLabel('Full name').fill('Ana Cruz');
  await placed.getByLabel('Mobile number').fill('0917 123 4567');
  await placed.getByRole('button', { name: /^Book/ }).click();
  const [payment] = await Promise.all([
    page.waitForEvent('popup'),
    placed.getByRole('link', { name: 'Pay deposit ₱750.00' }).click(),
  ]);
  await expect(payment.getByRole('heading', { name: 'Pay PHP 750.00' })).toBeVisible();
  const checkoutId = checkoutIdOf(payment);
  await payment.getByRole('link', { name: 'Pay', exact: true }).click();
  await expect(payment.getByTestId('close-this-tab')).toBeVisible();
  expect(await sendWebhook(checkoutId)).toBe(200);
  await expect(placed.getByTestId('booking-status')).toHaveText('Confirmed', { timeout: 40_000 });
});

test('a builder’s own button to a trip opens the widget, and other links stay links', async ({
  page,
  staffPage,
  site,
}) => {
  const trip = WEB_ORIGIN + (await transfer(staffPage, 'Button Vans'));
  const businessPage = trip.slice(0, trip.indexOf('/services/'));
  const buttons = `<a href="${trip}" target="_blank"><span>Reserve</span></a>
    <a href="${businessPage}">All trips</a>
    <a href="${trip.replace(WEB_ORIGIN, site.url)}">Elsewhere</a>`;
  site.pages = {
    '/': html(SCRIPT + buttons),
    [trip.slice(WEB_ORIGIN.length)]: html('<h1>Another site</h1>'),
  };

  await page.goto(site.url);
  await page.waitForFunction(() => 'KumpasEmbed' in window);
  await page.getByText('Reserve').click();
  const dialog = page.getByRole('dialog', { name: 'Reserve' });
  await expect(dialog).toContainText('Button Vans');
  await bookTransfer(page.frameLocator('[data-kumpas-widget] iframe'));
  await dialog.getByRole('button', { name: 'Close booking' }).click();
  await expect(page.getByRole('link', { name: 'Reserve' })).toBeFocused();

  // A link to the business's whole page, or to an address like a trip's on another site.
  await page.getByRole('link', { name: 'All trips' }).click();
  await expect(page).toHaveURL(businessPage);
  await page.goto(site.url);
  await page.waitForFunction(() => 'KumpasEmbed' in window);
  await page.getByRole('link', { name: 'Elsewhere' }).click();
  await expect(page.getByRole('heading', { name: 'Another site' })).toBeVisible();
});

test('the widget opens when a site merges or inlines scripts, and hides empty boxes', async ({
  page,
  staffPage,
  site,
}) => {
  const trip = WEB_ORIGIN + (await transfer(staffPage, 'Merged Vans'));
  site.pages = {
    '/merged': html(`<script src="/all.js" async></script>${link(trip)}`),
    '/all.js': LOADER,
    '/inlined': html(`<script>${LOADER}</script>${link(trip)}`),
    '/theme': html(`<style>div:empty{display:none}</style>${SCRIPT}${link(trip)}`),
  };
  for (const path of ['/merged', '/inlined', '/theme']) {
    await test.step(path, async () => {
      await page.goto(site.url + path);
      await page.waitForFunction(() => 'KumpasEmbed' in window, null, { timeout: 5_000 });
      await page.getByRole('link', { name: 'Book now' }).click();
      const dialog = page.getByRole('dialog', { name: 'Book now' });
      await expect(dialog).toBeVisible();
      // The page's messages are heard: the window's bar names the business.
      await expect(dialog).toContainText('Merged Vans');
      const widget = page.frameLocator('[data-kumpas-widget] iframe');
      await expect(widget.getByRole('heading', { name: 'Van to El Nido' })).toBeVisible();
    });
  }
});
