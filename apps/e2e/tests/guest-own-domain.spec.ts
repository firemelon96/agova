import { createBusiness, giveLiveDomain, setPlan } from '../setup/business';
import { KUMPAS_ORIGIN, WEB_PORT } from '../setup/settings';
import { asOwner, dateIn, publishTour, publishWebsite } from './actions';
import { expect, test } from './fixtures';
import { checkoutIdOf, connectPayMongo, sendWebhook, servePaymentPage } from './paymongo';

// A business's guest pages on its own domain (ADR-0017 decision 8). Made-up names, which the
// tests' browser sends to the web app (playwright.config.ts).

const at = (host: string, path = '/') => `http://${host}:${WEB_PORT}${path}`;

test('a guest walks through the website on the business’s own domain', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Own Domain Tours');
  const organizationId = await asOwner(staffPage, business);
  await setPlan(organizationId, 'website');
  const serviceId = await publishTour(staffPage, organizationId, 'Island hopping');
  await publishWebsite(staffPage, organizationId, 'Our own islands');
  const host = await giveLiveDomain(organizationId);
  const date = dateIn(3);

  // www goes to the main address, with the rest of the link kept.
  await page.goto(at(`www.${host}`, '/find?x=1'));
  await expect(page).toHaveURL(at(host, '/find?x=1'));
  await page.getByTestId('website-name').click();
  await expect(page).toHaveURL(at(host));
  await expect(page.getByRole('heading', { name: 'Our own islands' })).toBeVisible();

  // Every link stays on the domain, without /b/ in it.
  const links = await page
    .getByRole('link')
    .evaluateAll((all) => all.map((link) => link.getAttribute('href') ?? ''));
  expect(links.length).toBeGreaterThan(3);
  expect(links.filter((href) => href.startsWith('/b/') || href.startsWith(KUMPAS_ORIGIN))).toEqual(
    [],
  );

  await page.getByTestId('trip-card').getByRole('link').first().click();
  await expect(page).toHaveURL(at(host, `/services/${serviceId}`));
  await page.getByRole('link', { name: `${date.label}, open` }).click();
  await page
    .getByTestId('public-departures')
    .getByRole('link', { name: `Island hopping on ${date.label}` })
    .click();
  await expect(page).toHaveURL(new RegExp(`^${at(host, '/book')}\\?`));
  await expect(page.getByRole('button', { name: 'Book now' })).toBeVisible();
  expect(await page.context().cookies(at(host))).toEqual([]);

  // A link copied from Kumpas's address opens at its clean address.
  await page.goto(at(host, `/b/${business.slug}/services/${serviceId}`));
  await expect(page).toHaveURL(at(host, `/services/${serviceId}`));

  // Nothing else of Kumpas is here.
  for (const path of ['/sign-in', '/account', `/o/${organizationId}`, '/embed/b/x/book']) {
    expect((await page.goto(at(host, path)))?.status(), path).toBe(404);
  }
  expect((await page.goto(at(host, '/api/auth/get-session')))?.status()).toBe(404);
});

test('a guest books with a deposit on the domain, pays, and finds the booking again', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Domain Deposit Tours');
  const organizationId = await asOwner(staffPage, business);
  await setPlan(organizationId, 'website');
  await connectPayMongo(staffPage, organizationId);
  const serviceId = await publishTour(staffPage, organizationId, 'Island hopping', {
    depositPercent: 50,
  });
  const host = await giveLiveDomain(organizationId);
  await servePaymentPage(page);

  await page.goto(at(host, `/services/${serviceId}?date=${dateIn(3).iso}`));
  await page.getByTestId('public-departures').getByRole('link').click();
  await page.getByLabel('Full name').fill('Ana Cruz');
  await page.getByLabel('Mobile number').fill('0917 123 4567');
  await page.getByRole('button', { name: 'Book and pay ₱750.00' }).click();
  await expect(page.getByRole('heading', { name: 'Pay PHP 750.00' })).toBeVisible();
  const checkoutId = checkoutIdOf(page);
  await page.getByRole('link', { name: 'Pay', exact: true }).click();

  // Back on the domain. As anywhere, only PayMongo's own message confirms the booking.
  const status = page.getByTestId('booking-status');
  await expect(status).toHaveText('Confirming your deposit');
  expect(page.url()).toContain(at(host, '/bookings/'));
  expect(await sendWebhook(checkoutId)).toBe(200);
  await expect(status).toHaveText('Confirmed', { timeout: 20_000 });
  const reference = await page.getByTestId('reference').innerText();

  await page.goto(at(host, '/find'));
  await page.getByLabel('Booking reference').fill(reference);
  await page.getByLabel(/phone/i).fill('0917 123 4567');
  await page.getByRole('button', { name: /^Find/ }).click();
  await expect(status).toHaveText('Confirmed');
  expect(page.url()).toContain(at(host, `/bookings/${reference}?`));

  // The pages on Kumpas name the domain as the address to list.
  for (const [path, own] of [
    ['', '/'],
    [`/services/${serviceId}`, `/services/${serviceId}`],
    ['/find', '/find'],
  ]) {
    await page.goto(`/b/${business.slug}${path}`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      new RegExp(`^https://${host}${own === '/' ? '/?' : own}$`),
    );
  }
});

test('without a published website the domain shows the trips, light and for guests', async ({
  page,
  staffPage,
}) => {
  const organizationId = await asOwner(staffPage, await createBusiness('Plain Domain Tours'));
  await setPlan(organizationId, 'website');
  await publishTour(staffPage, organizationId, 'Island hopping');
  const host = await giveLiveDomain(organizationId, true);

  await page.emulateMedia({ colorScheme: 'dark' });
  const response = await page.goto(at(host));
  await expect(page).toHaveURL(at(`www.${host}`));
  expect(response?.headers()).toMatchObject({
    'cross-origin-opener-policy': 'unsafe-none',
    'x-frame-options': 'DENY',
    'strict-transport-security': 'max-age=86400',
  });
  await expect(page.getByTestId('trip-card')).toHaveCount(1);
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
  await expect(page.getByTestId('theme-menu')).toHaveCount(0);

  // Kumpas's own pages are linked where they are.
  await expect(page.getByRole('link', { name: 'Kumpas home' })).toHaveAttribute(
    'href',
    `${KUMPAS_ORIGIN}/`,
  );
  await expect(page.getByRole('link', { name: 'Privacy' })).toHaveAttribute(
    'href',
    `${KUMPAS_ORIGIN}/privacy`,
  );

  const booking = await page.goto(at(`www.${host}`, '/bookings/ABCD2345?t=made-up'));
  expect(booking?.headers()['referrer-policy']).toBe('no-referrer');
  await expect(page.getByText('We could not find this booking.')).toBeVisible();
});

test('off the Website plan the domain leads to the page on Kumpas', async ({ page, staffPage }) => {
  const business = await createBusiness('Former Domain Tours');
  const host = await giveLiveDomain(await asOwner(staffPage, business));
  await page.goto(at(host, '/find'));
  await expect(page).toHaveURL(`${KUMPAS_ORIGIN}/b/${business.slug}/find`);
});

test('an address nobody connected shows nothing', async ({ page }) => {
  expect((await page.goto(at('nobody.own-domain.test')))?.status()).toBe(404);
});
