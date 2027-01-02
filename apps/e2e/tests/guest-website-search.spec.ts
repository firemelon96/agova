import { createBusiness, setPlan } from '../setup/business';
import { asOwner, bookTour, dateIn, publishTour, publishWebsite } from './actions';
import { expect, test } from './fixtures';

test('a guest picks a day and a group at the top of the website', async ({ page }) => {
  const business = await createBusiness('Search Tours');
  const organizationId = await asOwner(page, business);
  await setPlan(organizationId, 'website');
  await publishWebsite(page, organizationId, 'Boat tours in El Nido');

  // Nothing to book yet, so nothing to search.
  const search = page.getByTestId('trip-search');
  await page.goto(`/b/${business.slug}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Boat tours in El Nido');
  await expect(search).toHaveCount(0);

  await publishTour(page, organizationId, 'Tour A', { activity: 'ISLAND_HOPPING' });
  await page.goto(`/b/${business.slug}`);
  await expect(page.getByTestId('website-cover')).toContainText('Book online and pay on the day.');
  const day = (days: number) => search.getByRole('button', { name: dateIn(days).label });
  await expect(day(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(search.getByRole('button', { name: 'Earlier days' })).toBeDisabled();
  await day(3).click();
  await expect(day(3)).toHaveAttribute('aria-pressed', 'true');
  await expect(day(1)).toHaveAttribute('aria-pressed', 'false');

  await expect(search.getByRole('status')).toHaveText('2');
  await search.getByRole('button', { name: 'More adults' }).click();
  await expect(search.getByRole('status')).toHaveText('3');

  // The chosen day is kept while looking at later ones.
  await search.getByRole('button', { name: 'Later days' }).click();
  await expect(day(7)).toBeVisible();
  await expect(day(3)).toHaveCount(0);
  await search.getByRole('link', { name: 'See 1 tour free' }).click();
  await expect(page.getByRole('heading', { name: /^Tours on / })).toBeInViewport();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test('a guest sees what is free that day for the group, and books it', async ({
  page,
  browser,
  isMobile,
}) => {
  const business = await createBusiness('Free Tours');
  const organizationId = await asOwner(page, business);
  await setPlan(organizationId, 'website');
  const tourA = await publishTour(page, organizationId, 'Tour A');
  await publishTour(page, organizationId, 'Tour B');
  await publishWebsite(page, organizationId, 'Boat tours in El Nido');
  const day = dateIn(1);
  const next = dateIn(2);
  // One of Tour A's 10 seats goes.
  await bookTour(page, organizationId, tourA, day.iso);

  const guest = await browser.newPage();
  await guest.goto(`/b/${business.slug}`);
  const cards = guest.getByTestId('trip-card');
  const search = guest.getByTestId('trip-search');
  await expect(search.getByRole('link', { name: 'See 2 tours free' })).toBeVisible();
  await expect(cards.first()).toContainText('08:00, 9 left');
  await expect(cards.first()).toContainText('Room for 2.');
  await expect(cards.first()).toContainText('₱3,000');

  // Ten no longer fit on Tour A, so the free tour comes first and A offers its next day.
  for (let i = 0; i < 8; i++) await search.getByRole('button', { name: 'More adults' }).click();
  await expect(search.getByRole('link', { name: 'See 1 tour free' })).toBeVisible();
  await expect(cards.first()).toContainText('Tour B');
  await expect(cards.last()).toContainText('Only 9 seats left.');
  await cards.last().getByRole('button', { name: /^Try / }).click();
  await expect(search.getByRole('button', { name: next.label })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(guest.getByRole('heading', { name: /^Tours on / })).toBeFocused();
  await expect(cards.first()).toContainText('Tour A');

  // On phones the day and group stay at the foot once the search is out of sight.
  const bar = guest.getByTestId('trip-search-bar');
  await cards.last().scrollIntoViewIfNeeded();
  if (isMobile) await expect(bar).toContainText('10 adults');
  else await expect(bar).toBeHidden();

  // The day and the group go along to the booking form, where the group can still change.
  await cards
    .first()
    .getByRole('link', { name: /^Choose: / })
    .click();
  await expect(guest).toHaveURL(new RegExp(`date=${next.iso}&adults=10#availability$`));
  await guest.getByRole('link', { name: /^Book Tour A on / }).click();
  await expect(guest.getByTestId('adults-count')).toHaveText('10');
  await expect(guest.getByText('₱15,000.00').first()).toBeVisible();
  await guest.close();
});

test('the trips stay listed when the seats cannot be loaded', async ({ page }) => {
  const business = await createBusiness('Offline Tours');
  const organizationId = await asOwner(page, business);
  await setPlan(organizationId, 'website');
  await publishTour(page, organizationId, 'Tour A');
  await publishWebsite(page, organizationId, 'Boat tours in El Nido');
  const departures = '**/api/v1/public/organizations/*/departures?*';
  // An answer that makes no sense, as from a faulty network.
  await page.route(departures, (route) => route.fulfill({ json: {} }));
  await page.goto(`/b/${business.slug}`);
  await expect(page.getByText('We could not check the seats right now.')).toBeVisible();
  const card = page.getByTestId('trip-card');
  await expect(card).toContainText('From ₱1,500');
  await expect(card.getByRole('link', { name: 'See dates: Tour A' })).toBeVisible();
  await page.unroute(departures);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(card).toContainText('Room for 2.');
});
