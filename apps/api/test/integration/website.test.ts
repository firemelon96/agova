import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  defaultWebsiteContent,
  NO_WEBSITE_IMAGES,
  publicWebsiteResponseSchema,
  websiteResponseSchema,
  type WebsiteContent,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrganization, setOrganizationPlan } from '../../src/organizations/service';
import { NEEDS_ADDRESS, NEEDS_WEBSITE_PLAN } from '../../src/website/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Business websites (ADR-0017 step 3) against real PostgreSQL.
//   Org A (Website plan): owner, admin, staff.   Org B (Booking page plan): ownerB.
//   Org C (Website plan, no public address): ownerC.   outsider: no organization.
const db = integrationDb();
const { app, auth, logs } = buildTestApp({ db });
const tag = randomUUID();
const short = tag.slice(0, 8);
const password = `Pw-${randomUUID()}`;
const userEmails: string[] = [];
const orgIds: string[] = [];

interface Person {
  id: string;
  cookie: string;
}

async function person(prefix: string): Promise<Person> {
  const email = `${prefix}-${tag}@example.test`;
  userEmails.push(email);
  const { id } = await createCredentialUser(auth, {
    email,
    password,
    name: `${prefix} Person`,
    emailVerified: true,
  });
  const res = await request(app)
    .post('/api/auth/sign-in/email')
    .set('x-forwarded-for', nextClientIp())
    .set('origin', WEB_ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  const cookie = setCookie.find((h) => h.startsWith('better-auth.session_token='));
  if (!cookie) throw new Error('No session cookie');
  return { id, cookie: cookie.split(';')[0] ?? '' };
}

let owner: Person, admin: Person, staff: Person, ownerB: Person, ownerC: Person;
let outsider: Person;
let orgA: string, orgB: string, orgC: string;
const slugA = `site-a-${short}`;
const slugB = `site-b-${short}`;
const nameA = `Site A ${tag}`;

beforeAll(async () => {
  [owner, admin, staff, ownerB, ownerC, outsider] = (await Promise.all(
    ['owner', 'admin', 'staff', 'ownerb', 'ownerc', 'outsider'].map(person),
  )) as [Person, Person, Person, Person, Person, Person];
  const make = async (name: string, ownerUserId: string, slug?: string) =>
    (await createOrganization(db, { name, timezone: 'Asia/Manila', ownerUserId, slug })).id;
  orgA = await make(nameA, owner.id, slugA);
  orgB = await make(`Site B ${tag}`, ownerB.id, slugB);
  orgC = await make(`Site C ${tag}`, ownerC.id);
  orgIds.push(orgA, orgB, orgC);
  await setOrganizationPlan(db, orgA, 'WEBSITE');
  await setOrganizationPlan(db, orgC, 'WEBSITE');
  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
      { organizationId: orgA, userId: staff.id, role: 'STAFF' },
    ],
  });
  await db.organizationProfile.create({
    data: { organizationId: orgA, description: 'Small groups, local guides.' },
  });
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const path = (org: string, rest = '') => `/api/v1/organizations/${org}/website${rest}`;
const get = (who: Person, org = orgA) => request(app).get(path(org)).set('cookie', who.cookie);
const saveDraft = (who: Person, body: object, org = orgA) =>
  request(app)
    .put(path(org, '/draft'))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
const post = (who: Person, action: 'publish' | 'unpublish', org = orgA) =>
  request(app)
    .post(path(org, `/${action}`))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie);
const publicSite = async (slug = slugA) => {
  const res = await request(app)
    .get(`/api/v1/public/organizations/${slug}/website`)
    .set('x-forwarded-for', nextClientIp());
  expect(res.status).toBe(200);
  return publicWebsiteResponseSchema.parse(res.body).website;
};

const content: WebsiteContent = {
  ...defaultWebsiteContent(nameA, null),
  brandColour: 'ocean',
  fontPairing: 'classic',
  cover: { headline: 'Island hopping in El Nido', tagline: 'Small boats, quiet beaches.' },
  about: { enabled: true, body: 'Family-run since 2010.\nLocal guides.', photoAlt: '' },
  quotes: {
    enabled: true,
    items: [{ quote: 'Best day of our trip.', name: 'Ana', detail: 'Manila, March 2026' }],
  },
  faq: { enabled: false, items: [{ question: 'Is lunch included?', answer: 'Yes.' }] },
  facts: { enabled: true, since: '2010, family-run', groupSize: 'Up to 12 guests on a boat' },
  compare: {
    enabled: true,
    advice: 'First time? Take Tour A.',
    tripIds: ['00000000-0000-4000-8000-000000000001'],
  },
  contact: { enabled: true, directions: 'Ten minutes by tricycle from town.' },
};

describe('reading the website', () => {
  it('starts every member on a first draft from the public page, unpublished', async () => {
    for (const who of [owner, admin, staff]) {
      const res = await get(who);
      expect(res.status).toBe(200);
      const body = websiteResponseSchema.parse(res.body);
      expect(body).toEqual({
        plan: 'WEBSITE',
        link: `/b/${slugA}`,
        draft: defaultWebsiteContent(nameA, 'Small groups, local guides.'),
        draftImages: NO_WEBSITE_IMAGES,
        live: false,
        liveLogo: null,
        publishedAt: null,
        unpublishedChanges: true,
      });
    }
    expect(await publicSite()).toBeNull();
  });

  it('hides other businesses: 404 for non-members', async () => {
    expect((await get(outsider)).status).toBe(404);
    expect((await get(ownerB)).status).toBe(404);
    expect((await saveDraft(ownerB, content)).status).toBe(404);
    expect((await post(ownerB, 'publish')).status).toBe(404);
    expect((await post(ownerB, 'unpublish')).status).toBe(404);
  });
});

describe('saving and publishing', () => {
  it('refuses staff', async () => {
    expect((await saveDraft(staff, content)).status).toBe(403);
    expect((await post(staff, 'publish')).status).toBe(403);
    expect((await post(staff, 'unpublish')).status).toBe(403);
  });

  it('refuses content outside the preset', async () => {
    const bad = [
      { ...content, extra: '<script>alert(1)</script>' },
      { ...content, brandColour: '#ff0000' },
      { ...content, preset: 'other' },
      { ...content, cover: { headline: '  ', tagline: '' } },
      { ...content, cover: { headline: 'Two\nlines', tagline: '' } },
      { ...content, about: { enabled: true, body: 'x'.repeat(3001) } },
      { ...content, about: { enabled: true, body: 'Hidden‮text' } },
      { ...content, about: { enabled: true, body: 'x', html: '<b>x</b>' } },
      {
        ...content,
        quotes: { enabled: true, items: Array(7).fill(content.quotes.items[0]) },
      },
      { ...content, compare: { enabled: true, advice: '', tripIds: ['not-an-id'] } },
      { ...content, contact: { enabled: true, directions: '', map: 'https://x.test' } },
    ];
    for (const body of bad) {
      expect((await saveDraft(owner, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await db.organizationSite.findUnique({ where: { organizationId: orgA } })).toBeNull();
  });

  it('refuses to publish before a draft is saved', async () => {
    const res = await post(owner, 'publish');
    expect(res.status).toBe(409);
  });

  it('saves the draft without publishing it', async () => {
    const res = await saveDraft(admin, content);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = websiteResponseSchema.parse(res.body);
    expect(body.draft).toEqual(content);
    expect(body.live).toBe(false);
    expect(body.unpublishedChanges).toBe(true);
    expect((await get(staff)).body).toEqual(body);
    expect(await publicSite()).toBeNull();
    // The log names the event, never the text.
    const line = logs()
      .split('\n')
      .find((l) => l.includes('"website.draft_saved"'))!;
    expect(line).toContain(orgA);
    expect(line).not.toContain('Island hopping');
  });

  it('publishes the saved draft and shows it publicly', async () => {
    const res = await post(admin, 'publish');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = websiteResponseSchema.parse(res.body);
    expect(body).toMatchObject({ live: true, unpublishedChanges: false, link: `/b/${slugA}` });
    expect(body.publishedAt).not.toBeNull();
    expect(await publicSite()).toEqual({
      content,
      images: NO_WEBSITE_IMAGES,
      publishedAt: body.publishedAt,
    });
    // Another business's address shows nothing of it.
    expect(await publicSite(slugB)).toBeNull();
  });

  it('keeps showing the published copy while the draft changes', async () => {
    const edited = { ...content, cover: { headline: 'New headline', tagline: '' } };
    const body = websiteResponseSchema.parse((await saveDraft(owner, edited)).body);
    expect(body).toMatchObject({ live: true, unpublishedChanges: true, draft: edited });
    expect((await publicSite())?.content).toEqual(content);
    await post(owner, 'publish');
    expect((await publicSite())?.content).toEqual(edited);
    await saveDraft(owner, content);
    await post(owner, 'publish');
  });

  it('still shows a website published before the new home page had its own texts', async () => {
    const { facts: _facts, compare: _compare, contact: _contact, ...rest } = content;
    const old = { ...rest, contact: { enabled: true } };
    await db.organizationSite.update({
      where: { organizationId: orgA },
      data: { draft: old, published: old },
    });
    expect((await publicSite())?.content).toMatchObject({
      cover: content.cover,
      facts: { enabled: true, since: '', groupSize: '' },
      compare: { enabled: true, advice: '', tripIds: [] },
      contact: { enabled: true, directions: '' },
    });
    // Nothing for the owner to publish just because the editor has new fields.
    expect(websiteResponseSchema.parse((await get(owner)).body).unpublishedChanges).toBe(false);
    await saveDraft(owner, content);
    await post(owner, 'publish');
  });

  it('unpublishes and keeps both copies', async () => {
    const res = await post(owner, 'unpublish');
    expect(res.status).toBe(200);
    const body = websiteResponseSchema.parse(res.body);
    expect(body).toMatchObject({ live: false, draft: content, unpublishedChanges: false });
    expect(await publicSite()).toBeNull();
    const row = await db.organizationSite.findUniqueOrThrow({ where: { organizationId: orgA } });
    expect(row.published).toEqual(content);
    // Publishing again shows it.
    await post(owner, 'publish');
    expect((await publicSite())?.content).toEqual(content);
  });

  it('refuses to publish without a public address', async () => {
    expect((await saveDraft(ownerC, content, orgC)).status).toBe(200);
    const res = await post(ownerC, 'publish', orgC);
    expect(res.status).toBe(409);
    expect((res.body as { error: { message: string } }).error.message).toBe(NEEDS_ADDRESS);
  });
});

describe('plans', () => {
  it('refuses saving and publishing on the Booking page plan; unpublishing is allowed', async () => {
    const save = await saveDraft(ownerB, content, orgB);
    expect(save.status).toBe(403);
    expect((save.body as { error: { message: string } }).error.message).toBe(NEEDS_WEBSITE_PLAN);
    expect((await post(ownerB, 'publish', orgB)).status).toBe(403);
    expect((await post(ownerB, 'unpublish', orgB)).status).toBe(200);
    const body = websiteResponseSchema.parse((await get(ownerB, orgB)).body);
    expect(body).toMatchObject({ plan: 'BOOKING_PAGE', live: false });
  });

  it('takes the site down when the business leaves the Website plan, keeping the draft', async () => {
    expect((await publicSite())?.content).toEqual(content);
    await setOrganizationPlan(db, orgA, 'BOOKING_PAGE');
    expect(await publicSite()).toBeNull();
    const body = websiteResponseSchema.parse((await get(owner)).body);
    expect(body).toMatchObject({ plan: 'BOOKING_PAGE', live: false, draft: content });
    expect((await saveDraft(owner, content)).status).toBe(403);
    expect((await post(owner, 'publish')).status).toBe(403);

    // Moving back does not show it again until it is published.
    await setOrganizationPlan(db, orgA, 'WEBSITE');
    expect(await publicSite()).toBeNull();
    expect((await post(owner, 'publish')).status).toBe(200);
    expect((await publicSite())?.content).toEqual(content);
  });

  it('never shows a live site whose business is off the Website plan', async () => {
    // Even if `live` were left on, the plan decides (belt and braces).
    await db.organization.update({ where: { id: orgA }, data: { plan: 'BOOKING_PAGE' } });
    expect(await publicSite()).toBeNull();
    await db.organization.update({ where: { id: orgA }, data: { plan: 'WEBSITE' } });
    expect((await publicSite())?.content).toEqual(content);
  });
});

describe('a publish racing the plan switch', () => {
  it('never leaves a live site on the Booking page plan', async () => {
    for (let round = 0; round < 8; round++) {
      await setOrganizationPlan(db, orgA, 'WEBSITE');
      const [published] = await Promise.all([
        post(owner, 'publish'),
        setOrganizationPlan(db, orgA, 'BOOKING_PAGE'),
      ]);
      // Either the publish went first and the switch took the site down, or it was refused.
      expect([200, 403]).toContain(published.status);
      const row = await db.organizationSite.findUniqueOrThrow({ where: { organizationId: orgA } });
      expect(row.live).toBe(false);
      expect(await publicSite()).toBeNull();
    }
    await setOrganizationPlan(db, orgA, 'WEBSITE');
  });
});

describe('the public read', () => {
  it('is 404 for an unknown address', async () => {
    const res = await request(app)
      .get(`/api/v1/public/organizations/nobody-${short}/website`)
      .set('x-forwarded-for', nextClientIp());
    expect(res.status).toBe(404);
  });
});
