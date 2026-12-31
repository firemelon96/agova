import { randomUUID } from 'node:crypto';
import type { APIResponse, Page } from '@playwright/test';
import type { Business } from '../setup/business';
import { WEB_ORIGIN } from '../setup/settings';
import { expect } from './fixtures';

/** Signs in through the page, as a person does. */
export async function signIn(page: Page, { email, password }: { email: string; password: string }) {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** Publishes the business's website with its first draft and this headline (Website plan). */
export async function publishWebsite(page: Page, organizationId: string, headline: string) {
  const website = `/api/v1/organizations/${organizationId}/website`;
  const { draft } = (await (await page.request.get(website)).json()) as {
    draft: { cover: object };
  };
  const saved = await page.request.put(`${website}/draft`, {
    data: { ...draft, cover: { ...draft.cover, headline } },
    headers: { origin: WEB_ORIGIN },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  await post(page, `${website}/publish`, {});
}

async function post(page: Page, path: string, data: object): Promise<APIResponse> {
  const res = await page.request.post(path, { data, headers: { origin: WEB_ORIGIN } });
  expect(res.ok(), `POST ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res;
}

/**
 * Signs the page's visitor in as the owner without the form, for tests about something else.
 * Returns the organization's ID.
 */
export async function asOwner(page: Page, { owner }: Business): Promise<string> {
  await post(page, '/api/auth/sign-in/email', { email: owner.email, password: owner.password });
  await page.goto('/start');
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]{36}$/);
  return page.url().split('/').at(-1)!;
}

/** A published day tour through the API: 10 seats at 08:00 every day, ₱1,500 and ₱750. */
export async function publishTour(
  page: Page,
  organizationId: string,
  name: string,
  extra: { depositPercent?: number; activity?: string; keyFacts?: string[] } = {},
) {
  const services = `/api/v1/organizations/${organizationId}/services`;
  const created = await post(page, services, {
    name,
    durationMinutes: 480,
    defaultCapacity: 10,
    adultPrice: 150_000,
    childPrice: 75_000,
    departurePeriods: [{ name: 'Morning', startTime: '08:00' }],
    ...extra,
  });
  const { service } = (await created.json()) as { service: { id: string } };
  await post(page, `${services}/${service.id}/publish`, {});
  return service.id;
}

/** Staff book one adult on the 08:00 tour, through the API. Returns the booking's ID. */
export async function bookTour(
  page: Page,
  organizationId: string,
  serviceId: string,
  date: string,
) {
  const res = await post(page, `/api/v1/organizations/${organizationId}/bookings`, {
    idempotencyKey: randomUUID(),
    // 08:00 in Manila is midnight UTC.
    start: { serviceId, startsAt: `${date}T00:00:00.000Z` },
    adults: 1,
    source: 'WALK_IN',
    guest: { name: 'Ben Santos', phone: '0918 765 4321' },
  });
  return ((await res.json()) as { booking: { id: string } }).booking.id;
}

/** Picks a day on the open calendar, in the month shown or the next. */
export async function pickDay(page: Page, iso: string) {
  const day = page.locator(`[data-day="${iso}"]`).getByRole('button');
  await expect(page.getByRole('grid')).toBeVisible();
  if ((await day.count()) === 0) {
    await page.getByRole('button', { name: /next month/i }).click();
  }
  await day.click();
}

/** Opens a guest's booking from the business's list. */
export async function openBooking(staffPage: Page, organizationId: string, guest = 'Ana Cruz') {
  await staffPage.goto(`/o/${organizationId}/bookings?view=list`);
  const main = staffPage.getByRole('main');
  await main.getByRole('link', { name: guest }).first().click();
  await expect(staffPage.getByRole('heading', { name: guest })).toBeVisible();
}

/** A date `days` from today in the business's timezone: "2026-12-26" and "Sat, 26 Dec 2026". */
export function dateIn(days: number): { iso: string; label: string } {
  const iso = new Date(Date.now() + 8 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return {
    iso,
    label: `${part('weekday')}, ${part('day')} ${part('month')?.slice(0, 3)} ${part('year')}`,
  };
}
