import { createBusiness, giveLiveDomain, setPlan } from '../setup/business';
import { KUMPAS_ORIGIN, WEB_PORT } from '../setup/settings';
import { asOwner, dateIn, publishTour, publishWebsite } from './actions';
import { expect, test } from './fixtures';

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
