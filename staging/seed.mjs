// Made-up businesses and bookings for staging, put in once by staging.sh. They are made through
// the operator's command and the public API, so the rules of the branch that runs apply to them.
// Only tours, which every branch has: make transfers and rentals by hand on a branch with them.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

const SITE = 'http://127.0.0.1:3100';
/** The address the API trusts: the tunnel's when there is one (staging.sh). */
const ORIGIN = process.env.STAGING_ORIGIN || SITE;
const PASSWORD = 'staging-password';
const OUTBOX = new URL('.outbox/', import.meta.url);

/** One person's calls, from an address of their own so sign-in limits don't add up. */
function visitor(address) {
  let cookie = '';
  return async function call(method, path, body) {
    const res = await fetch(`${SITE}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        'x-forwarded-for': address,
        cookie,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    const set = res.headers.getSetCookie().map((line) => line.split(';')[0]);
    if (set.length > 0) cookie = set.join('; ');
    return res.json();
  };
}

/** Opens the newest invitation to this address, sets the password and signs in. */
async function join(email, address) {
  const invitation = readdirSync(OUTBOX)
    .sort()
    .reverse()
    .map((file) => readFileSync(new URL(file, OUTBOX), 'utf8'))
    .find((text) => text.split('\n').includes(`To: ${email}`));
  const token = /\/reset-password\/([^\s?]+)/.exec(invitation ?? '')?.[1];
  if (!token) throw new Error(`No invitation to ${email} in the saved emails.`);
  const call = visitor(address);
  await call('POST', '/api/auth/reset-password', { token, newPassword: PASSWORD });
  await call('POST', '/api/auth/sign-in/email', { email, password: PASSWORD });
  return call;
}

/** Runs one of the operator's commands in the API's container. */
function operator(command, ...args) {
  execFileSync(
    'docker',
    [
      'compose',
      '--file',
      'compose.yaml',
      'exec',
      '-T',
      'api',
      'node',
      `dist/${command}.js`,
      ...args,
    ],
    { cwd: import.meta.dirname, stdio: ['ignore', 'ignore', 'inherit'] },
  );
}

/** A business and its signed-in owner. */
async function business({ name, slug, ownerName, email, address }) {
  operator(
    'org-create',
    ...['--name', name, '--slug', slug, '--owner-email', email, '--owner-name', ownerName],
  );
  const call = await join(email, address);
  const { organizations } = await call('GET', '/api/v1/organizations');
  const { id } = organizations[0];
  return { id, call, slug, api: `/api/v1/organizations/${id}` };
}

async function publish({ call, api }, service) {
  const { service: made } = await call('POST', `${api}/services`, service);
  await call('POST', `${api}/services/${made.id}/publish`);
  return made.id;
}

/** The tour's next starts that guests can book, from tomorrow. */
async function nextStarts({ call, slug }, serviceId) {
  const day = (offset) =>
    new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', {
      timeZone: 'Asia/Manila',
    });
  const query = new URLSearchParams({ from: day(1), to: day(14), serviceId });
  const { departures } = await call(
    'GET',
    `/api/v1/public/organizations/${slug}/departures?${query}`,
  );
  return departures.map(({ startsAt }) => ({ serviceId, startsAt }));
}

const bay = await business({
  name: 'Bacuit Bay Tours (staging)',
  slug: 'bacuit-bay',
  ownerName: 'Lorna Reyes',
  email: 'owner@example.test',
  address: '10.0.0.1',
});
// Descriptions and itineraries come with the Website plan; the other business has the basic one.
operator('org-set-plan', '--organization', bay.id, '--plan', 'website');
await bay.call('POST', `${bay.api}/members`, {
  email: 'staff@example.test',
  name: 'Paolo Cruz',
  role: 'STAFF',
});
await join('staff@example.test', '10.0.0.2');

const hopping = await publish(bay, {
  name: 'Island hopping, lagoons and beaches',
  description: 'A shared boat to three lagoons and two beaches, with lunch on board.',
  durationMinutes: 480,
  defaultCapacity: 15,
  adultPrice: 150_000,
  childPrice: 100_000,
  infantPrice: 0,
  privatePrice: 1_800_000,
  departurePeriods: [{ name: 'Morning', startTime: '08:00' }],
});
const kayak = await publish(bay, {
  name: 'Sunset kayak',
  description: 'Two hours along the shore with a guide. We confirm each request by email.',
  confirmationMode: 'ON_REQUEST',
  durationMinutes: 120,
  defaultCapacity: 8,
  adultPrice: 90_000,
  departurePeriods: [{ name: 'Sunset', startTime: '16:00' }],
});
await publish(bay, {
  name: 'Three days around the bay',
  description: 'Two nights in a beach camp, with boats and meals.',
  tourType: 'PACKAGE',
  durationDays: 3,
  durationNights: 2,
  defaultCapacity: 10,
  adultPrice: 950_000,
  departurePeriods: [{ name: 'Morning', startTime: '09:00' }],
  itinerary: [{ day: 1, title: 'Lagoons' }],
  inclusions: [{ category: 'MEAL', description: 'All meals' }],
});

const [first, second, third] = await nextStarts(bay, hopping);
for (const [start, adults, children, source, name, paid] of [
  [first, 2, 1, 'MESSENGER', 'Ana Santos', 400_000],
  [first, 4, 0, 'HOTEL', 'Ben Dizon', 200_000],
  [second, 2, 0, 'WALK_IN', 'Carla Lim', 0],
  [third, 6, 2, 'PHONE', 'Dennis Uy', 0],
]) {
  const { booking } = await bay.call('POST', `${bay.api}/bookings`, {
    idempotencyKey: randomUUID(),
    start,
    adults,
    children,
    source,
    guest: { name, phone: '0917 000 0000' },
  });
  if (paid > 0) {
    await bay.call('POST', `${bay.api}/bookings/${booking.id}/payments`, {
      idempotencyKey: randomUUID(),
      amount: paid,
      method: 'GCASH',
    });
  }
}

// A guest's own request, waiting for the business to approve it.
const requested = (await nextStarts(bay, kayak)).at(-1);
await visitor('10.0.0.3')('POST', `/api/v1/public/organizations/${bay.slug}/bookings`, {
  idempotencyKey: randomUUID(),
  start: requested,
  adults: 2,
  guest: { name: 'Ella Ramos', phone: '0918 000 0000', email: 'guest@example.test' },
});

// A second business, to see that neither can reach the other's records.
const other = await business({
  name: 'Honda Bay Boats (staging)',
  slug: 'honda-bay',
  ownerName: 'Marco Villa',
  email: 'other-owner@example.test',
  address: '10.0.0.4',
});
await publish(other, {
  name: 'Honda Bay day trip',
  durationMinutes: 420,
  defaultCapacity: 12,
  adultPrice: 120_000,
  departurePeriods: [{ name: 'Morning', startTime: '08:30' }],
});
console.log('staging: made-up businesses, tours and bookings added');
