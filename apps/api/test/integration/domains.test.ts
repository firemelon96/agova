import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  domainResponseSchema,
  errorResponseSchema,
  publicCatalogResponseSchema,
  type DomainStatus,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DomainLookup } from '../../src/domains/dns';
import { DOMAIN_CHECK_RULE } from '../../src/domains/routes';
import {
  addDomain,
  DOMAIN_TAKEN,
  DOMAINS_OFF,
  goLive as goLiveCommand,
  KUMPAS_DOMAIN,
  NO_DOMAIN,
  NO_WWW,
  WWW_NOT_READY,
  ONE_DOMAIN,
} from '../../src/domains/service';
import { sweepDomains } from '../../src/domains/sweep';
import { createOrganization, setOrganizationPlan } from '../../src/organizations/service';
import { NEEDS_ADDRESS, NEEDS_WEBSITE_PLAN } from '../../src/website/service';
import { OWN_DOMAIN_WRITE_RULE } from '../../src/app';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Businesses' own domains (ADR-0017 decision 8) against real PostgreSQL, with a stand-in for DNS.
//   Org A (Website plan): owner, admin, staff.   Org B (Website plan): ownerB.
//   Org C (Website plan, no public address) and Org D (Booking page plan): ownerC.
const db = integrationDb();
const IP = '203.0.113.10';
const txt = new Map<string, string[]>();
const ipv4 = new Map<string, string[]>();
let dnsDown = false;
const read = (records: Map<string, string[]>) => (name: string) =>
  dnsDown ? Promise.reject(new Error('timeout')) : Promise.resolve(records.get(name) ?? []);
const lookup: DomainLookup = { txt: read(txt), ipv4: read(ipv4), ipv6: () => Promise.resolve([]) };

const { app, auth } = buildTestApp({ db, domains: { lookup, targetIp: IP } });
const tag = randomUUID();
const short = tag.slice(0, 8);
const host = `tours-${short}.com`;
const password = `Pw-${randomUUID()}`;
const userEmails: string[] = [];
let orgIds: string[] = [];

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
let orgA: string, orgB: string, orgC: string, orgD: string;

beforeAll(async () => {
  [owner, admin, staff, ownerB, ownerC] = (await Promise.all(
    ['owner', 'admin', 'staff', 'ownerb', 'ownerc'].map(person),
  )) as [Person, Person, Person, Person, Person];
  const make = async (letter: string, ownerUserId: string, slug?: string) =>
    (
      await createOrganization(db, {
        name: `Domain ${letter} ${tag}`,
        timezone: 'Asia/Manila',
        ownerUserId,
        slug,
      })
    ).id;
  orgA = await make('A', owner.id, `dom-a-${short}`);
  orgB = await make('B', ownerB.id, `dom-b-${short}`);
  orgC = await make('C', ownerC.id);
  orgD = await make('D', ownerC.id, `dom-d-${short}`);
  orgIds = [orgA, orgB, orgC, orgD];
  for (const id of [orgA, orgB, orgC]) await setOrganizationPlan(db, id, 'WEBSITE');
  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
      { organizationId: orgA, userId: staff.id, role: 'STAFF' },
    ],
  });
});

beforeEach(async () => {
  await db.organizationDomain.deleteMany({ where: { organizationId: { in: orgIds } } });
  txt.clear();
  ipv4.clear();
  dnsDown = false;
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

type Method = 'get' | 'post' | 'put' | 'delete';
const call = (who: Person, method: Method, org = orgA, rest = '', body?: object) =>
  request(app)
    [method](`/api/v1/organizations/${org}/domain${rest}`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
const add = (who: Person, org = orgA, domain = host) => call(who, 'post', org, '', { domain });
const check = (who: Person, org = orgA) => call(who, 'post', org, '/check');
const messageOf = (res: { body: unknown } | undefined) =>
  errorResponseSchema.parse(res?.body).error.message;
const domainOf = (res: { body: unknown }) => {
  const { domain } = domainResponseSchema.parse(res.body);
  if (!domain) throw new Error('No domain');
  return domain;
};
const tokenOf = async (org: string) =>
  `kumpas-verify=${(await db.organizationDomain.findUniqueOrThrow({ where: { organizationId: org } })).token}`;
/** Sets every record right for the organization's domain. */
const point = async (org: string, hostname = host) => {
  txt.set(`_kumpas.${hostname}`, [await tokenOf(org)]);
  ipv4.set(hostname, [IP]);
  ipv4.set(`www.${hostname}`, [IP]);
};
const goLive = (org: string) =>
  db.organizationDomain.update({
    where: { organizationId: org },
    data: { status: 'LIVE', claimed: true, liveAt: new Date() },
  });
const statusOf = async (org: string): Promise<DomainStatus> =>
  (await db.organizationDomain.findUniqueOrThrow({ where: { organizationId: org } })).status;

describe('who may see and change the domain', () => {
  it('lets every member see it, and only the owner and admins change it', async () => {
    expect((await add(admin)).status).toBe(201);
    expect((await call(staff, 'get')).status).toBe(200);
    for (const res of [
      await add(staff),
      await check(staff),
      await call(staff, 'put', orgA, '/main-address', { useWww: true }),
      await call(staff, 'delete'),
    ]) {
      expect(res.status).toBe(403);
    }
    expect((await call(owner, 'delete')).status).toBe(200);
  });

  it('hides it from other businesses and signed-out visitors', async () => {
    await add(owner);
    for (const res of [
      await call(ownerB, 'get'),
      await add(ownerB, orgA),
      await check(ownerB, orgA),
      await call(ownerB, 'put', orgA, '/main-address', { useWww: true }),
      await call(ownerB, 'delete', orgA),
    ]) {
      expect(res.status).toBe(404);
    }
    expect((await request(app).get(`/api/v1/organizations/${orgA}/domain`)).status).toBe(401);
    expect(await statusOf(orgA)).toBe('PENDING');
  });
});

describe('adding a domain', () => {
  it('starts with none, then lists the records to add', async () => {
    expect((await call(owner, 'get')).body).toEqual({ available: true, domain: null });
    const domain = domainOf(await add(owner, orgA, `https://WWW.${host}/`));
    expect(domain).toMatchObject({
      hostname: host,
      mainHost: host,
      withWww: true,
      status: 'PENDING',
      lastCheckedAt: null,
      offAt: null,
    });
    expect(domain.records).toEqual([
      {
        purpose: 'OWNERSHIP',
        type: 'TXT',
        name: '_kumpas',
        fullName: `_kumpas.${host}`,
        value: await tokenOf(orgA),
        status: 'UNCHECKED',
        found: [],
      },
      {
        purpose: 'ADDRESS',
        type: 'A',
        name: '@',
        fullName: host,
        value: IP,
        status: 'UNCHECKED',
        found: [],
      },
      {
        purpose: 'WWW',
        type: 'CNAME',
        name: 'www',
        fullName: `www.${host}`,
        value: host,
        status: 'UNCHECKED',
        found: [],
      },
    ]);
  });

  it('needs two records and no www for a part of a domain', async () => {
    const domain = domainOf(await add(owner, orgA, `book.${host}`));
    expect(domain.withWww).toBe(false);
    expect(domain.records.map((r) => [r.type, r.name])).toEqual([
      ['TXT', '_kumpas.book'],
      ['A', 'book'],
    ]);
    const www = await call(owner, 'put', orgA, '/main-address', { useWww: true });
    expect([www.status, messageOf(www)]).toEqual([409, NO_WWW]);
  });

  it('refuses a second one, even when both are sent at once', async () => {
    const both = await Promise.all([add(owner), add(admin, orgA, `other-${host}`)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(messageOf(both.find((r) => r.status === 409))).toBe(ONE_DOMAIN);
  });

  it('refuses a bad name, and Kumpas’s own', async () => {
    expect((await add(owner, orgA, 'not a domain')).status).toBe(400);
    const deps = { db, lookup, targetIp: IP, webOrigin: 'https://getkumpas.com' };
    for (const own of ['getkumpas.com', 'shop.getkumpas.com']) {
      await expect(addDomain(deps, orgA, own)).rejects.toThrow(KUMPAS_DOMAIN);
    }
    expect(await db.organizationDomain.count({ where: { organizationId: orgA } })).toBe(0);
  });

  it('needs the Website plan and a public address', async () => {
    const noPlan = await add(ownerC, orgD);
    expect([noPlan.status, messageOf(noPlan)]).toEqual([403, NEEDS_WEBSITE_PLAN]);
    const noAddress = await add(ownerC, orgC);
    expect([noAddress.status, messageOf(noAddress)]).toEqual([409, NEEDS_ADDRESS]);
  });

  it('is off where the server has no address set', async () => {
    const off = buildTestApp({ db, domains: { lookup, targetIp: null } });
    const path = `/api/v1/organizations/${orgA}/domain`;
    const seen = await request(off.app).get(path).set('cookie', owner.cookie);
    expect(seen.body).toEqual({ available: false, domain: null });
    const res = await request(off.app)
      .post(path)
      .set('origin', WEB_ORIGIN)
      .set('cookie', owner.cookie)
      .send({ domain: host });
    expect([res.status, messageOf(res)]).toEqual([503, DOMAINS_OFF]);
  });
});

describe('checking the domain', () => {
  it('shows what is wrong, then verifies once every record is right', async () => {
    await add(owner);
    txt.set(`_kumpas.${host}`, [await tokenOf(orgA)]);
    ipv4.set(host, ['198.51.100.7']);
    const waiting = domainOf(await check(owner));
    expect(waiting.status).toBe('PENDING');
    expect(waiting.lastCheckedAt).not.toBeNull();
    expect(waiting.records.map((r) => [r.status, r.found])).toEqual([
      ['OK', []],
      ['WRONG', ['198.51.100.7']],
      ['MISSING', []],
    ]);
    await point(orgA);
    expect(domainOf(await check(admin)).status).toBe('VERIFIED');
  });

  it('switches a live domain off, and back on by itself', async () => {
    await add(owner);
    await point(orgA);
    await check(owner);
    await goLive(orgA);
    ipv4.set(host, ['198.51.100.7']);
    const off = domainOf(await check(owner));
    expect(off.status).toBe('OFF');
    expect(off.offAt).not.toBeNull();
    await point(orgA);
    expect(domainOf(await check(owner))).toMatchObject({ status: 'LIVE', offAt: null });
  });

  it('changes nothing when DNS does not answer', async () => {
    await add(owner);
    await point(orgA);
    await check(owner);
    await goLive(orgA);
    dnsDown = true;
    const domain = domainOf(await check(owner));
    expect(domain.status).toBe('LIVE');
    expect(domain.records.map((r) => r.status)).toEqual(['UNKNOWN', 'UNKNOWN', 'UNKNOWN']);
  });

  it('needs a domain, and the Website plan', async () => {
    const none = await check(owner);
    expect([none.status, messageOf(none)]).toEqual([404, NO_DOMAIN]);
    expect((await call(owner, 'delete')).status).toBe(404);
    await add(ownerB, orgB);
    await setOrganizationPlan(db, orgB, 'BOOKING_PAGE');
    try {
      expect((await check(ownerB, orgB)).status).toBe(403);
      expect((await call(ownerB, 'get', orgB)).status).toBe(200);
      expect((await call(ownerB, 'delete', orgB)).status).toBe(200);
    } finally {
      await setOrganizationPlan(db, orgB, 'WEBSITE');
    }
  });

  it('is limited per business', async () => {
    const fresh = buildTestApp({ db, domains: { lookup, targetIp: IP } });
    const again = (org: string, who: Person) =>
      request(fresh.app)
        .post(`/api/v1/organizations/${org}/domain/check`)
        .set('origin', WEB_ORIGIN)
        .set('cookie', who.cookie);
    for (let i = 0; i < DOMAIN_CHECK_RULE.max; i += 1) {
      expect((await again(orgA, owner)).status).toBe(404);
    }
    const limited = await again(orgA, admin);
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect((await again(orgB, ownerB)).status).toBe(404);
  });
});

describe('two businesses and one domain', () => {
  it('lets an unproven claim block nobody', async () => {
    await add(ownerB, orgB);
    expect((await add(owner)).status).toBe(201);
    await point(orgA);
    expect(domainOf(await check(owner)).status).toBe('VERIFIED');
    // B's own proof is not in DNS: it learns nothing about A.
    const other = domainOf(await check(ownerB, orgB));
    expect([other.status, other.records[0]?.status]).toEqual(['PENDING', 'WRONG']);
    expect(await statusOf(orgA)).toBe('VERIFIED');
  });

  it('keeps it with the holder while both have proof', async () => {
    await add(owner);
    await point(orgA);
    await check(owner);
    await add(ownerB, orgB);
    txt.set(`_kumpas.${host}`, [await tokenOf(orgA), await tokenOf(orgB)]);
    const taken = await check(ownerB, orgB);
    expect([taken.status, messageOf(taken)]).toEqual([409, DOMAIN_TAKEN]);
    expect([await statusOf(orgA), await statusOf(orgB)]).toEqual(['VERIFIED', 'PENDING']);
  });

  it('moves it once the former holder’s proof is gone', async () => {
    await add(owner);
    await point(orgA);
    await check(owner);
    await goLive(orgA);
    await add(ownerB, orgB);
    await point(orgB);
    expect(domainOf(await check(ownerB, orgB)).status).toBe('VERIFIED');
    expect([await statusOf(orgA), await statusOf(orgB)]).toEqual(['OFF', 'VERIFIED']);
  });

  it('gives it to one when both prove it at once', async () => {
    await add(owner);
    await add(ownerB, orgB);
    await point(orgA);
    txt.set(`_kumpas.${host}`, [await tokenOf(orgA), await tokenOf(orgB)]);
    const both = await Promise.all([check(owner), check(ownerB, orgB)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect([await statusOf(orgA), await statusOf(orgB)].sort()).toEqual(['PENDING', 'VERIFIED']);
  });

  it('is enforced by the database', async () => {
    await add(owner);
    await add(ownerB, orgB);
    const verify = (organizationId: string) =>
      db.organizationDomain.update({
        where: { organizationId },
        data: { status: 'VERIFIED', claimed: true },
      });
    await verify(orgA);
    await expect(verify(orgB)).rejects.toMatchObject({ code: 'P2002' });
    // The claim cannot drift from the status.
    await expect(
      db.organizationDomain.update({ where: { organizationId: orgB }, data: { claimed: true } }),
    ).rejects.toThrow();
  });
});

it('sets the main address', async () => {
  await add(owner);
  const www = await call(admin, 'put', orgA, '/main-address', { useWww: true });
  expect(domainOf(www)).toMatchObject({ useWww: true, mainHost: `www.${host}` });
  expect((await call(owner, 'put', orgA, '/main-address', {})).status).toBe(400);
});

it('sends the guests of a live domain only to a www address that works', async () => {
  await add(owner);
  await point(orgA);
  await goLive(orgA);
  const set = (useWww: boolean) => call(owner, 'put', orgA, '/main-address', { useWww });
  ipv4.set(`www.${host}`, ['198.51.100.7']);
  const wrong = await set(true);
  expect([wrong.status, messageOf(wrong)]).toEqual([409, WWW_NOT_READY]);
  dnsDown = true;
  expect((await set(true)).status).toBe(409);
  dnsDown = false;
  expect(domainOf(await call(owner, 'get')).mainHost).toBe(host);
  await point(orgA);
  expect(domainOf(await set(true)).mainHost).toBe(`www.${host}`);
  // Back is always possible, even while www is broken.
  ipv4.delete(`www.${host}`);
  expect(domainOf(await set(false)).mainHost).toBe(host);
});

describe('GET /api/v1/public/domains/:host', () => {
  const find = (name: string) =>
    request(app).get(`/api/v1/public/domains/${name}`).set('x-forwarded-for', nextClientIp());

  it('names the business of a live domain, at both its addresses', async () => {
    await add(owner);
    await add(ownerB, orgB, `other-${short}.com`);
    await goLive(orgA);
    await goLive(orgB);
    for (const name of [host, `www.${host}`]) {
      const res = await find(name);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ slug: `dom-a-${short}`, mainHost: host, onPlan: true });
    }
    expect((await find(`other-${short}.com`)).body).toMatchObject({ slug: `dom-b-${short}` });
    await point(orgA);
    await call(owner, 'put', orgA, '/main-address', { useWww: true });
    expect((await find(host)).body).toMatchObject({ mainHost: `www.${host}` });
  });

  it('finds nothing for a domain that is not live, or a name that is not one', async () => {
    await add(owner);
    expect((await find(host)).status).toBe(404);
    await goLive(orgA);
    for (const name of [`x.${host}`, `www.www.${host}`, `${host}%2F`, 'localhost', '%00']) {
      expect((await find(name)).status, name).toBe(404);
    }
    await db.organizationDomain.update({
      where: { organizationId: orgA },
      data: { status: 'OFF', claimed: false },
    });
    expect((await find(host)).status).toBe(404);
  });

  it('has no www address for a part of a domain', async () => {
    await add(owner, orgA, `book.${host}`);
    await goLive(orgA);
    expect((await find(`book.${host}`)).status).toBe(200);
    expect((await find(`www.book.${host}`)).status).toBe(404);
  });

  it('says when the business left the Website plan', async () => {
    await add(owner);
    await goLive(orgA);
    await setOrganizationPlan(db, orgA, 'BOOKING_PAGE');
    try {
      expect((await find(host)).body).toMatchObject({ slug: `dom-a-${short}`, onPlan: false });
    } finally {
      await setOrganizationPlan(db, orgA, 'WEBSITE');
    }
  });
});

describe('guest writes from a business’s own domain', () => {
  const at = (name: string) => `http://${name}:3000`;
  const write = (path: string, origin: string, cookie?: string) => {
    const req = request(app)
      .post(`/api/v1${path}`)
      .set('origin', origin)
      .set('x-forwarded-for', nextClientIp());
    return (cookie ? req.set('cookie', cookie) : req).send({
      reference: 'ABCD2345',
      contact: '09171234567',
    });
  };
  const slug = `dom-a-${short}`;
  const lookupPath = `/public/organizations/${slug}/bookings/lookup`;
  const bookPath = `/public/organizations/${slug}/bookings`;

  beforeEach(async () => {
    await add(owner);
    await goLive(orgA);
  });

  it('reach booking and the booking lookup, at both its addresses', async () => {
    for (const name of [host, `www.${host}`]) {
      // Past the check: no such booking, and an incomplete booking form.
      expect((await write(lookupPath, at(name))).status).toBe(404);
      expect((await write(bookPath, at(name))).status).toBe(400);
    }
  });

  it('are refused everywhere else', async () => {
    for (const path of [
      `/public/organizations/dom-b-${short}/bookings`,
      `/public/organizations/dom-b-${short}/bookings/lookup`,
      `/organizations/${orgA}/bookings`,
      `/organizations/${orgA}/domain/check`,
      '/access-requests',
      '/me',
      `${bookPath}/x`,
    ]) {
      expect((await write(path, at(host), owner.cookie)).status, path).toBe(403);
    }
  });

  it('are refused from any other address', async () => {
    for (const origin of [
      at(`x.${host}`),
      at(`${host}.evil.example`),
      `http://${host}`,
      `http://${host}:3001`,
      `https://${host}:3000`,
      `${at(host)}/`,
      'null',
    ]) {
      expect((await write(bookPath, origin)).status, origin).toBe(403);
    }
  });

  it('are refused without a look in the database for a client that keeps trying', async () => {
    const from = nextClientIp();
    const post = (origin: string) =>
      request(app)
        .post(`/api/v1${bookPath}`)
        .set('origin', origin)
        .set('x-forwarded-for', from)
        .send({});
    for (let i = 0; i < OWN_DOMAIN_WRITE_RULE.max; i++) {
      expect((await post(at(`n${i}.example.com`))).status).toBe(403);
    }
    expect((await post(at(host))).status).toBe(403);
    // Another guest is not held up, and Kumpas's own address is never counted.
    expect((await write(bookPath, at(host))).status).toBe(400);
    expect((await post(WEB_ORIGIN)).status).toBe(400);
  });

  it('stop when the domain is not live, or the business leaves the Website plan', async () => {
    await setOrganizationPlan(db, orgA, 'BOOKING_PAGE');
    try {
      expect((await write(bookPath, at(host))).status).toBe(403);
    } finally {
      await setOrganizationPlan(db, orgA, 'WEBSITE');
    }
    await db.organizationDomain.update({
      where: { organizationId: orgA },
      data: { status: 'OFF', claimed: false },
    });
    expect((await write(bookPath, at(host))).status).toBe(403);
  });

  it('names the live main address for search engines', async () => {
    const address = async (org = 'a') =>
      publicCatalogResponseSchema.parse(
        (
          await request(app)
            .get(`/api/v1/public/organizations/dom-${org}-${short}`)
            .set('x-forwarded-for', nextClientIp())
        ).body,
      ).ownAddress;
    expect(await address()).toBe(host);
    await point(orgA);
    await call(owner, 'put', orgA, '/main-address', { useWww: true });
    expect(await address()).toBe(`www.${host}`);
    await add(ownerB, orgB, `other-${short}.com`);
    expect(await address('b')).toBeNull();
    await setOrganizationPlan(db, orgA, 'BOOKING_PAGE');
    try {
      expect(await address()).toBeNull();
    } finally {
      await setOrganizationPlan(db, orgA, 'WEBSITE');
    }
  });
});

describe('the regular checks and their emails', () => {
  const HOUR = 60 * 60 * 1000;
  const team = 'team@example.test';
  const deps = { db, lookup, webOrigin: 'https://kumpas.example', teamEmail: team };
  const log = { info: () => undefined, error: () => undefined };
  /** A sweep `hours` from now, of these tests' businesses only. */
  const sweep = (hours = 0) =>
    sweepDomains({
      ...deps,
      targetIp: IP,
      log,
      organizationIds: orgIds,
      now: () => new Date(Date.now() + hours * HOUR),
    });
  const emails = async (org = orgA) =>
    (
      await db.emailOutbox.findMany({
        where: { organizationId: org, kind: 'DOMAIN_CHANGE' },
        orderBy: [{ createdAt: 'asc' }, { toAddress: 'asc' }],
      })
    ).map((email) => [email.toAddress.split('-')[0], email.subject]);
  const checkedAt = async (org = orgA) =>
    (await db.organizationDomain.findUniqueOrThrow({ where: { organizationId: org } }))
      .lastCheckedAt;

  beforeEach(async () => {
    await db.emailOutbox.deleteMany({ where: { organizationId: { in: orgIds } } });
  });

  it('goes from waiting to live, off and back, telling who should know', async () => {
    await add(owner);
    await sweep();
    expect([await statusOf(orgA), await emails()]).toEqual(['PENDING', []]);

    // The owner fixes the records: the next hourly check finds them.
    await point(orgA);
    await sweep(0.5);
    expect(await statusOf(orgA)).toBe('PENDING');
    await sweep(1);
    expect(await statusOf(orgA)).toBe('VERIFIED');
    expect(await emails()).toEqual([[team, `Domain ready to set up: ${host}`]]);

    // The operator's command, twice: one email.
    expect(await goLiveCommand(deps, host)).toEqual({ changed: true });
    expect(await goLiveCommand(deps, host)).toEqual({ changed: false });
    expect(await statusOf(orgA)).toBe('LIVE');
    expect((await emails()).slice(1)).toEqual([['owner', `${host} is live`]]);

    // Once a day while live.
    ipv4.set(host, ['198.51.100.7']);
    await sweep(23);
    expect(await statusOf(orgA)).toBe('LIVE');
    await sweep(24);
    expect(await statusOf(orgA)).toBe('OFF');
    expect((await emails()).slice(2)).toEqual([
      ['admin', `${host} stopped working`],
      ['owner', `${host} stopped working`],
    ]);

    // Still wrong an hour later: nobody is told again. Then it comes back by itself.
    await sweep(1);
    expect(await emails()).toHaveLength(4);
    await point(orgA);
    await sweep(1);
    expect(await statusOf(orgA)).toBe('LIVE');
    expect((await emails()).slice(4)).toEqual([['owner', `${host} is working again`]]);
  });

  it('leaves domains alone off the Website plan', async () => {
    await add(owner);
    await point(orgA);
    await setOrganizationPlan(db, orgA, 'BOOKING_PAGE');
    try {
      expect(await sweep(48)).toEqual({ checked: 0, changed: 0, failed: 0 });
      expect(await checkedAt()).toBeNull();
      expect(await goLiveCommand(deps, host)).toBeNull();
    } finally {
      await setOrganizationPlan(db, orgA, 'WEBSITE');
    }
  });

  it('makes only a verified domain live', async () => {
    await add(owner);
    expect(await goLiveCommand(deps, host)).toBeNull();
    expect(await goLiveCommand(deps, `nobody-${short}.com`)).toBeNull();
    expect([await statusOf(orgA), await emails()]).toEqual(['PENDING', []]);
  });

  it('goes on after a domain another business holds, and tells one that lost its own', async () => {
    await add(owner);
    await point(orgA);
    await sweep();
    await goLiveCommand(deps, host);
    await add(ownerB, orgB);
    // Both claims are in DNS: A keeps it, and B is checked without failing the sweep.
    txt.set(`_kumpas.${host}`, [await tokenOf(orgA), await tokenOf(orgB)]);
    expect(await sweep()).toEqual({ checked: 1, changed: 0, failed: 0 });
    expect(await checkedAt(orgB)).not.toBeNull();
    // A's record is gone: the domain changed hands.
    txt.set(`_kumpas.${host}`, [await tokenOf(orgB)]);
    await sweep(1);
    expect([await statusOf(orgA), await statusOf(orgB)]).toEqual(['OFF', 'VERIFIED']);
    expect((await emails()).slice(-2)).toEqual([
      ['admin', `${host} stopped working`],
      ['owner', `${host} stopped working`],
    ]);
    expect(await emails(orgB)).toEqual([[team, `Domain ready to set up: ${host}`]]);
  });

  it('does not send the same news twice a day, however often it changes', async () => {
    await add(owner);
    for (let i = 0; i < 4; i++) {
      await point(orgA);
      await call(owner, 'post', orgA, '/check');
      txt.clear();
      await call(owner, 'post', orgA, '/check');
    }
    // The app under test has no team address, so the sweep sends the one there is.
    for (let i = 1; i < 4; i++) {
      await point(orgA);
      await sweep(i * 2);
      txt.clear();
      await sweep(i * 2 + 1);
    }
    expect(await emails()).toEqual([[team, `Domain ready to set up: ${host}`]]);
    // A day later it is news again.
    await db.emailOutbox.updateMany({
      where: { organizationId: orgA },
      data: { createdAt: new Date(Date.now() - 25 * HOUR) },
    });
    await point(orgA);
    await sweep(10);
    expect(await emails()).toHaveLength(2);
  });

  it('stops at a few emails a day about ever new domains', async () => {
    for (let i = 0; i < 7; i++) {
      const name = `n${i}.${host}`;
      await add(owner, orgA, name);
      await point(orgA, name);
      await sweep();
      await call(owner, 'delete');
    }
    expect(await emails()).toHaveLength(5);
  });

  it('saves what DNS says even with characters the database refuses', async () => {
    await add(owner);
    txt.set(`_kumpas.${host}`, ['a\u0000b\ud83d', `${'x'.repeat(99)}😀😀`]);
    expect(await sweep()).toEqual({ checked: 1, changed: 0, failed: 0 });
    const domain = domainOf(await call(owner, 'get'));
    expect(domain.records[0]?.found).toEqual(['ab', `${'x'.repeat(99)}😀`]);
  });

  it('gives a domain that fails to be checked its next turn like any other', async () => {
    await add(owner);
    // The real database, except that saving a check fails.
    const failing = new Proxy(db, {
      get: (target, key) =>
        key === '$transaction'
          ? () => Promise.reject(new Error('refused'))
          : (Reflect.get(target, key) as unknown),
    });
    const report = await sweepDomains({
      ...deps,
      db: failing,
      targetIp: IP,
      log,
      organizationIds: orgIds,
    });
    expect(report).toEqual({ checked: 1, changed: 0, failed: 1 });
    expect(await checkedAt()).not.toBeNull();
    expect((await sweep(0.5)).checked).toBe(0);
  });

  it('writes links the reader can use', async () => {
    await add(owner);
    await point(orgA);
    await sweep();
    await goLiveCommand(deps, host);
    ipv4.set(host, []);
    await sweep(24);
    const bodies = (
      await db.emailOutbox.findMany({ where: { organizationId: orgA }, orderBy: { id: 'asc' } })
    ).map((email) => email.body);
    expect(bodies[0]).toContain(`sudo ./domain.sh add ${host}`);
    // The words the business chose come last, labelled.
    expect(bodies[0]?.split('\n\n').at(-1)).toBe(
      `The business, by the name it typed itself: "Domain A ${tag}"`,
    );
    expect(bodies[0]?.split(`Domain A ${tag}`)).toHaveLength(2);
    expect(bodies[1]).toContain(`https://${host}`);
    expect(bodies[1]).toContain(`https://kumpas.example/o/${orgA}/website?tab=domain`);
    expect(bodies[2]).toContain(`https://kumpas.example/b/dom-a-${short}`);
  });
});
