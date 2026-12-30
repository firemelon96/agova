import { randomUUID } from 'node:crypto';
import type { APIResponse, FrameLocator, Locator, Page } from '@playwright/test';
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
  extra: { depositPercent?: number } = {},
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

/** A published transfer through the API, ₱700 a seat of 12 or ₱6,000 the vehicle, with one trip. */
export async function publishTransfer(
  page: Page,
  organizationId: string,
  name: string,
  { date, ...extra }: { date: string } & Record<string, unknown>,
) {
  const organization = `/api/v1/organizations/${organizationId}`;
  const created = await post(page, `${organization}/services`, {
    name,
    kind: 'TRANSFER',
    routeFrom: 'Puerto Princesa',
    routeTo: 'El Nido',
    durationMinutes: 330,
    defaultCapacity: 12,
    adultPrice: 70_000,
    privatePrice: 600_000,
    ...extra,
  });
  const { service } = (await created.json()) as { service: { id: string } };
  await post(page, `${organization}/services/${service.id}/publish`, {});
  await post(page, `${organization}/departures`, {
    serviceId: service.id,
    startDate: date,
    times: ['08:00'],
  });
  return service.id;
}

/** A published rental through the API: ₱500 a day, 2 guests an item, open 08:00 to 18:00. */
export async function publishRental(
  page: Page,
  organizationId: string,
  name: string,
  itemCount: number,
) {
  const services = `/api/v1/organizations/${organizationId}/services`;
  const created = await post(page, `${services}/rentals`, {
    name,
    itemCount,
    guestsPerUnit: 2,
    dailyPrice: 50_000,
    minDays: 1,
    opensAtMinute: 8 * 60,
    closesAtMinute: 18 * 60,
    place: 'Rizal Street shop',
  });
  const { service } = (await created.json()) as { service: { id: string } };
  await post(page, `${services}/${service.id}/publish`, {});
  return service.id;
}

/** A published room type through the API: ₱3,000 a night with 2 adults, ₱500 per extra adult. */
export async function publishRoom(
  page: Page,
  organizationId: string,
  name: string,
  roomCount: number,
  extra: object = {},
) {
  const services = `/api/v1/organizations/${organizationId}/services`;
  const created = await post(page, `${services}/accommodation`, {
    name,
    roomCount,
    guestsPerRoom: 3,
    adultsIncluded: 2,
    nightlyPrice: 300_000,
    extraAdultFee: 50_000,
    checkInMinute: 14 * 60,
    checkOutMinute: 11 * 60,
    place: 'Corong-Corong, El Nido',
    ...extra,
  });
  const { service } = (await created.json()) as { service: { id: string } };
  await post(page, `${services}/${service.id}/publish`, {});
  return service.id;
}

/** Staff book a room for some nights, through the API. Returns the booking's ID. */
export async function bookRoom(
  page: Page,
  organizationId: string,
  serviceId: string,
  stay: { checkIn: string; checkOut: string; guest: string },
) {
  const res = await post(page, `/api/v1/organizations/${organizationId}/bookings/stays`, {
    idempotencyKey: randomUUID(),
    serviceId,
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    rooms: 1,
    adults: 2,
    source: 'WALK_IN',
    guest: { name: stay.guest, phone: '0918 765 4321' },
  });
  return ((await res.json()) as { booking: { id: string } }).booking.id;
}

/** Staff rent out one item for a day from 09:00, through the API. Returns the booking's ID. */
export async function rentOut(page: Page, organizationId: string, serviceId: string, date: string) {
  const res = await post(page, `/api/v1/organizations/${organizationId}/bookings/rentals`, {
    idempotencyKey: randomUUID(),
    serviceId,
    date,
    startTime: '09:00',
    unit: 'DAY',
    length: 1,
    count: 1,
    guests: 1,
    source: 'WALK_IN',
    guest: { name: 'Ben Santos', phone: '0918 765 4321' },
  });
  return ((await res.json()) as { booking: { id: string } }).booking.id;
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
export async function pickDay(page: Page | FrameLocator, iso: string) {
  // The first days of the next month also show, greyed out, at the end of this one.
  const day = page.locator(`[data-day="${iso}"]:not([data-outside])`).getByRole('button');
  await expect(page.getByRole('grid').first()).toBeVisible();
  if (!(await day.isVisible())) {
    await page.getByRole('button', { name: /next month/i }).click();
  }
  await day.click();
}

/** Publishes the business's website in a colour, with the serif headings. It needs its plan first. */
export async function publishWebsite(page: Page, organizationId: string, brandColour: string) {
  const website = `/api/v1/organizations/${organizationId}/website`;
  const { draft } = (await (await page.request.get(website)).json()) as { draft: object };
  const saved = await page.request.put(`${website}/draft`, {
    data: { ...draft, brandColour, fontPairing: 'classic' },
    headers: { origin: WEB_ORIGIN },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  await post(page, `${website}/publish`, {});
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

/** On a transfer's page, goes on to the booking form with the choices made. */
export async function addPickUp(where: Page | FrameLocator) {
  await where.getByTestId('ticket').getByRole('link', { name: 'Add your pick-up' }).click();
}

/** One more trip of a transfer, at 08:00 on `date`. */
export async function scheduleTrip(
  page: Page,
  organizationId: string,
  serviceId: string,
  date: string,
) {
  await post(page, `/api/v1/organizations/${organizationId}/departures`, {
    serviceId,
    startDate: date,
    times: ['08:00'],
  });
}

/** Staff book 3 seats on a transfer's trip of `date`. */
export async function staffBookTransfer(
  page: Page,
  organizationId: string,
  serviceId: string,
  date: string,
) {
  const organization = `/api/v1/organizations/${organizationId}`;
  const listed = await page.request.get(
    `${organization}/departures?${new URLSearchParams({ serviceId, from: date, to: date })}`,
  );
  const { departures } = (await listed.json()) as { departures: { id: string }[] };
  await post(page, `${organization}/bookings`, {
    idempotencyKey: randomUUID(),
    departureId: departures[0]!.id,
    adults: 3,
    source: 'WALK_IN',
    guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567' },
    pickupPlace: 'Hotel Centro',
  });
}

/** The pick-up or drop-off field of a transfer's booking form. */
export function placeField(where: Page | FrameLocator | Locator, stop: string) {
  return where.getByRole('group', { name: stop }).getByLabel(/^Hotel or address/);
}
