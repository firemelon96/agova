import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { createBusiness } from '../setup/business';
import { WEB_ORIGIN } from '../setup/settings';
import {
  addPickUp,
  asOwner,
  dateIn,
  openBooking,
  pickDay,
  placeField,
  publishRoom,
  publishTour,
  publishTransfer,
} from './actions';
import { expect, test as base } from './fixtures';
import { checkoutIdOf, connectPayMongo, sendWebhook, servePaymentPage } from './paymongo';

/** The website's page: the code Kumpas gives to paste, and what the website hears back. */
const sitePage = (href: string) => `<!doctype html><title>Island site</title>
  <link rel="icon" href="data:,"><meta name="viewport" content="width=device-width">
  <h1>Island site</h1>
  <script src="${WEB_ORIGIN}/embed.js" async></script>
  <a href="${href.replaceAll('&', '&amp;')}" data-kumpas-book>Book now</a> <output></output>
  <script>
    document.addEventListener('kumpas:booked', (event) => {
      document.querySelector('output').textContent += event.detail.status + ' ';
    });
  </script>`;

/**
 * `site`: a business's own website, on another address than Kumpas (127.0.0.1, not localhost). A
 * real server, since Chrome lets no made-up internet address load anything from this computer.
 */
const test = base.extend<{ site: { url: string; book: string } }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the braces
  site: async ({}, use) => {
    const site = { url: '', book: '' };
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8').end(sitePage(site.book));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    site.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    await use(site);
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  },
});

// At a phone's screen density, Chrome on a desktop lays out a frame from another site too small.
test.use({ deviceScaleFactor: 1 });

/** Opens the website and presses its Book button. */
async function openWidget(page: Page, siteUrl: string, shows = 'public-departures') {
  await page.goto(siteUrl);
  await page.waitForFunction(() => 'KumpasEmbed' in window);
  await page.getByRole('link', { name: 'Book now' }).click();
  await expect(page.getByRole('dialog', { name: 'Book now' })).toBeVisible();
  const widget = page.frameLocator('[data-kumpas-widget] iframe');
  // The booking page fills the window and needs no sideways scrolling.
  const frame = await page.locator('[data-kumpas-widget] iframe').boundingBox();
  await expect(widget.getByTestId(shows)).toBeVisible();
  const width = await widget.locator('html').evaluate((html) => html.scrollWidth);
  expect(width).toBe(Math.round(frame!.width));
  return widget;
}

test('a guest books a transfer in the widget on the business’s website', async ({
  page,
  staffPage,
  site,
}) => {
  const business = await createBusiness('Widget Vans');
  const organizationId = await asOwner(staffPage, business);
  const date = dateIn(3);
  const serviceId = await publishTransfer(staffPage, organizationId, 'Van to El Nido', {
    date: date.iso,
  });

  site.book = `${WEB_ORIGIN}/b/${business.slug}/services/${serviceId}?date=${date.iso}`;
  const widget = await openWidget(page, site.url, 'transfer-picker');
  const dialog = page.getByRole('dialog', { name: 'Book now' });
  await expect(dialog).toContainText('Widget Vans');
  await expect(widget.getByRole('heading', { name: 'Van to El Nido' })).toBeVisible();
  await addPickUp(widget);
  await placeField(widget, 'Pick up in Puerto Princesa').fill('Bayside Inn');
  await widget.getByLabel('Name', { exact: true }).fill('Ana Cruz');
  await widget.getByLabel('Mobile number').fill('0917 123 4567');
  await widget.getByRole('button', { name: 'Book now' }).click();
  await expect(widget.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(widget.getByTestId('pickup')).toHaveText('Bayside Inn');

  // The website hears that a booking was made, and the guest never left it.
  await expect(page.locator('output')).toHaveText('CONFIRMED');
  expect(page.url()).toBe(site.url);
  await dialog.getByRole('button', { name: 'Close booking' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('link', { name: 'Book now' })).toBeFocused();

  await openBooking(staffPage, organizationId);
  await expect(staffPage.getByText('Bayside Inn')).toBeVisible();
});

test('a guest books a room by the night in the widget', async ({ page, staffPage, site }) => {
  const business = await createBusiness('Widget Stays');
  const organizationId = await asOwner(staffPage, business);
  const serviceId = await publishRoom(staffPage, organizationId, 'Garden room', 1, {
    depositPercent: null,
  });

  site.book = `${WEB_ORIGIN}/b/${business.slug}/services/${serviceId}`;
  const widget = await openWidget(page, site.url, 'stay-picker');
  await expect(widget.getByTestId('nights-hint')).toHaveText('Choose the day you arrive.');
  await pickDay(widget, dateIn(3).iso);
  await pickDay(widget, dateIn(5).iso);
  await expect(widget.getByTestId('total')).toHaveText('₱6,000.00');
  await widget.getByRole('link', { name: 'Book this room' }).click();
  await widget.getByLabel('Name', { exact: true }).fill('Ana Cruz');
  await widget.getByLabel('Mobile number').fill('0917 123 4567');
  await widget.getByRole('button', { name: 'Book now' }).click();
  await expect(widget.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(widget.getByTestId('stay-check-in')).toContainText(dateIn(3).label);
  await expect(page.locator('output')).toHaveText('CONFIRMED');
  await openBooking(staffPage, organizationId);
});

test('a deposit is paid in a new tab, and the widget then says the booking is confirmed', async ({
  page,
  staffPage,
  site,
}) => {
  const business = await createBusiness('Widget Tours');
  const organizationId = await asOwner(staffPage, business);
  await connectPayMongo(staffPage, organizationId);
  const serviceId = await publishTour(staffPage, organizationId, 'Island hopping', {
    depositPercent: 50,
  });
  await servePaymentPage(page);

  site.book = `${WEB_ORIGIN}/b/${business.slug}/services/${serviceId}?date=${dateIn(3).iso}`;
  const widget = await openWidget(page, site.url);
  await widget.getByTestId('public-departures').getByRole('link').click();
  await widget.getByLabel('Full name').fill('Ana Cruz');
  await widget.getByLabel('Mobile number').fill('0917 123 4567');
  await widget.getByRole('button', { name: /^Book/ }).click();
  const status = widget.getByTestId('booking-status');
  await expect(status).toHaveText('Waiting for your deposit');

  const newTab = page.waitForEvent('popup');
  await widget.getByRole('link', { name: 'Pay deposit ₱750.00' }).click();
  const payment = await newTab;
  await expect(payment.getByRole('heading', { name: 'Pay PHP 750.00' })).toBeVisible();
  const checkoutId = checkoutIdOf(payment);
  await payment.getByRole('link', { name: 'Pay', exact: true }).click();
  await expect(payment.getByTestId('close-this-tab')).toBeVisible();
  await expect(payment.getByTestId('booking-status')).toHaveText('Confirming your deposit');
  expect(await sendWebhook(checkoutId)).toBe(200);
  await payment.close();

  // The widget asks again by itself, at most every 30 seconds.
  await expect(status).toHaveText('Confirmed', { timeout: 40_000 });
  await expect(page.locator('output')).toHaveText('PENDING CONFIRMED');
});
