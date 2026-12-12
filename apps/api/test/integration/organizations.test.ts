import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { EmailSendError } from '@agova/notifications';
import {
  errorResponseSchema,
  organizationResponseSchema,
  organizationsResponseSchema,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOrganizationWithOwner,
  OwnerNotFoundError,
} from '../../src/organizations/create-with-owner';
import {
  availableSlug,
  createOrganization,
  setOrganizationPlan,
  setOrganizationSlug,
  SlugTakenError,
} from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Organizations and memberships (ADR-0012) against real PostgreSQL. Two organizations and three
// users with different memberships (testing rules: tenant isolation):
//   Alice: OWNER of A.   Bob: ADMIN of A and STAFF of B.   Carol: OWNER of B.
const db = integrationDb();
const { app, auth, emails } = buildTestApp({ db });
const tag = randomUUID();
const password = `Pw-${randomUUID()}`;
const userEmails: string[] = [];
const orgIds: string[] = [];

function newEmail(prefix: string): string {
  const email = `${prefix}-${tag}@example.test`;
  userEmails.push(email);
  return email;
}

interface Person {
  id: string;
  cookie: string;
}

async function person(prefix: string): Promise<Person> {
  const email = newEmail(prefix);
  const { id } = await createCredentialUser(auth, {
    email,
    password,
    name: prefix,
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

let alice: Person;
let bob: Person;
let carol: Person;
let orgA: string;
let orgB: string;

beforeAll(async () => {
  [alice, bob, carol] = [await person('alice'), await person('bob'), await person('carol')];
  orgA = (
    await createOrganization(db, {
      name: `A ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: alice.id,
    })
  ).id;
  orgB = (
    await createOrganization(db, { name: `B ${tag}`, timezone: 'UTC', ownerUserId: carol.id })
  ).id;
  orgIds.push(orgA, orgB);
  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: bob.id, role: 'ADMIN' },
      { organizationId: orgB, userId: bob.id, role: 'STAFF' },
    ],
  });
});

afterAll(async () => {
  // Memberships go with their organizations (cascade); then the users can be deleted.
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

function list(who: Person) {
  return request(app).get('/api/v1/organizations').set('cookie', who.cookie);
}

function detail(who: Person, id: string) {
  return request(app).get(`/api/v1/organizations/${id}`).set('cookie', who.cookie);
}

describe('GET /api/v1/organizations', () => {
  it('lists only the signed-in user’s organizations, with their role', async () => {
    const forAlice = organizationsResponseSchema.parse((await list(alice)).body);
    expect(forAlice.organizations).toEqual([{ id: orgA, name: `A ${tag}`, role: 'OWNER' }]);

    const forBob = organizationsResponseSchema.parse((await list(bob)).body);
    expect(forBob.organizations).toEqual([
      { id: orgA, name: `A ${tag}`, role: 'ADMIN' },
      { id: orgB, name: `B ${tag}`, role: 'STAFF' },
    ]);

    const forCarol = organizationsResponseSchema.parse((await list(carol)).body);
    expect(forCarol.organizations).toEqual([{ id: orgB, name: `B ${tag}`, role: 'OWNER' }]);
  });

  it('requires a session', async () => {
    const res = await request(app).get('/api/v1/organizations');
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('UNAUTHENTICATED');
  });
});

describe('GET /api/v1/organizations/:organizationId', () => {
  it('returns the organization and the member’s role', async () => {
    const res = await detail(bob, orgB);
    expect(res.status).toBe(200);
    expect(organizationResponseSchema.parse(res.body)).toMatchObject({
      organization: {
        id: orgB,
        name: `B ${tag}`,
        timezone: 'UTC',
        currency: 'PHP',
        plan: 'BOOKING_PAGE',
      },
      role: 'STAFF',
    });
    expect(organizationResponseSchema.parse((await detail(alice, orgA)).body).role).toBe('OWNER');
  });

  it('answers 404 for another organization, the same as for an unknown one', async () => {
    const other = await detail(carol, orgA);
    const unknown = await detail(carol, randomUUID());
    const malformed = await detail(carol, 'not-a-uuid');
    for (const res of [other, unknown, malformed]) {
      expect(res.status).toBe(404);
      expect(errorResponseSchema.parse(res.body).error.code).toBe('NOT_FOUND');
    }
    expect(errorResponseSchema.parse(other.body).error.message).toBe(
      errorResponseSchema.parse(unknown.body).error.message,
    );
    expect((await detail(alice, orgB)).status).toBe(404);
  });

  it('ignores an organization id smuggled in the query string', async () => {
    const res = await request(app)
      .get(`/api/v1/organizations/${orgA}?organizationId=${orgB}`)
      .set('cookie', carol.cookie);
    expect(res.status).toBe(404);
  });

  it('checks membership for every path under an organization, even unknown ones', async () => {
    const outsider = await request(app)
      .post(`/api/v1/organizations/${orgA}/members`)
      .set('origin', WEB_ORIGIN)
      .set('cookie', carol.cookie);
    expect(outsider.status).toBe(404);
    expect(errorResponseSchema.parse(outsider.body).error.message).toBe('Organization not found');

    // A member gets past the membership check and reaches routing (no such route).
    const member = await request(app)
      .get(`/api/v1/organizations/${orgA}/no-such-route`)
      .set('cookie', alice.cookie);
    expect(member.status).toBe(404);
    expect(errorResponseSchema.parse(member.body).error.message).toBe('Route not found');
  });

  it('requires a session', async () => {
    expect((await request(app).get(`/api/v1/organizations/${orgA}`)).status).toBe(401);
  });
});

describe('database rules', () => {
  it('refuses a second owner in the same organization', async () => {
    await expect(
      db.membership.update({
        where: { organizationId_userId: { organizationId: orgA, userId: bob.id } },
        data: { role: 'OWNER' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('refuses a second membership for the same user', async () => {
    await expect(
      db.membership.create({ data: { organizationId: orgA, userId: bob.id, role: 'STAFF' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('refuses to delete a user who still belongs to an organization', async () => {
    await expect(db.user.delete({ where: { id: carol.id } })).rejects.toThrow();
    expect(await db.user.count({ where: { id: carol.id } })).toBe(1);
  });

  it('refuses an empty organization name', async () => {
    await expect(
      db.organization.create({ data: { name: '   ', timezone: 'UTC' } }),
    ).rejects.toThrow();
  });

  it('removes memberships with their organization', async () => {
    const { id } = await createOrganization(db, {
      name: `Gone ${tag}`,
      timezone: 'UTC',
      ownerUserId: alice.id,
    });
    await db.organization.delete({ where: { id } });
    expect(await db.membership.count({ where: { organizationId: id } })).toBe(0);
  });
});

describe('createOrganizationWithOwner (org:create)', () => {
  const sender = emails;

  it('makes an existing user the owner without sending email', async () => {
    const before = emails.sent.length;
    const result = await createOrganizationWithOwner(
      { db, auth, sender },
      {
        name: `Existing ${tag}`,
        timezone: 'Asia/Manila',
        ownerEmail: userEmails[0]!.toUpperCase(),
      },
    );
    orgIds.push(result.organization.id);
    expect(result.ownerStatus).toBe('existing');
    expect(result.owner.id).toBe(alice.id);
    expect(emails.sent.length).toBe(before);
    const membership = await db.membership.findUniqueOrThrow({
      where: {
        organizationId_userId: { organizationId: result.organization.id, userId: alice.id },
      },
    });
    expect(membership.role).toBe('OWNER');
  });

  it('invites a new owner by email and makes them the owner', async () => {
    const email = newEmail('new-owner');
    const result = await createOrganizationWithOwner(
      { db, auth, sender },
      { name: `Invited ${tag}`, timezone: 'UTC', ownerEmail: email, ownerName: 'New Owner' },
    );
    orgIds.push(result.organization.id);
    expect(result.ownerStatus).toBe('invited');
    expect(result.invitationExpiresAt).toBeInstanceOf(Date);
    expect(emails.sent.at(-1)?.to).toBe(email);
    expect(emails.sent.at(-1)?.subject).toBe("You're invited to Kumpas");
    const owner = await db.membership.findFirstOrThrow({
      where: { organizationId: result.organization.id },
      select: { role: true, user: { select: { email: true } } },
    });
    expect(owner).toEqual({ role: 'OWNER', user: { email } });
  });

  it('refuses an unknown owner without --owner-name and creates nothing', async () => {
    const email = newEmail('nobody');
    await expect(
      createOrganizationWithOwner(
        { db, auth, sender },
        { name: `Nobody ${tag}`, timezone: 'UTC', ownerEmail: email },
      ),
    ).rejects.toBeInstanceOf(OwnerNotFoundError);
    expect(await db.organization.count({ where: { name: `Nobody ${tag}` } })).toBe(0);
    expect(await db.user.count({ where: { email } })).toBe(0);
  });

  it('still creates the organization when the invitation email fails', async () => {
    const email = newEmail('mail-fails');
    const failing = {
      send: () => Promise.reject(new EmailSendError('Email provider rejected the message', 500)),
    };
    const result = await createOrganizationWithOwner(
      { db, auth, sender: failing },
      { name: `Failed mail ${tag}`, timezone: 'UTC', ownerEmail: email, ownerName: 'Owner' },
    );
    orgIds.push(result.organization.id);
    expect(result.ownerStatus).toBe('invitation-failed');
    expect(
      await db.membership.count({
        where: { organizationId: result.organization.id, role: 'OWNER' },
      }),
    ).toBe(1);
  });
});

describe('plans (ADR-0017)', () => {
  it('starts on the booking page plan, switches, and shows the plan to every member', async () => {
    expect(await setOrganizationPlan(db, orgB, 'WEBSITE')).toEqual({
      id: orgB,
      name: `B ${tag}`,
      plan: 'WEBSITE',
    });
    expect(organizationResponseSchema.parse((await detail(bob, orgB)).body).organization.plan).toBe(
      'WEBSITE',
    );
    // Another organization is unchanged.
    expect(
      organizationResponseSchema.parse((await detail(alice, orgA)).body).organization.plan,
    ).toBe('BOOKING_PAGE');
    expect((await setOrganizationPlan(db, orgB, 'BOOKING_PAGE'))?.plan).toBe('BOOKING_PAGE');
  });

  it('returns null for an unknown organization', async () => {
    expect(await setOrganizationPlan(db, randomUUID(), 'WEBSITE')).toBeNull();
  });
});

describe('public booking page address (slug, ADR-0004 slice 2)', () => {
  // Unique per run; hex digits are valid slug characters.
  const slugA = `a-${tag.slice(0, 8)}`;
  const slugB = `b-${tag.slice(0, 8)}`;

  it('sets, changes and clears an address; an organization starts without one', async () => {
    expect(
      (await db.organization.findUniqueOrThrow({ where: { id: orgA }, select: { slug: true } }))
        .slug,
    ).toBeNull();
    expect(await setOrganizationSlug(db, orgA, slugA)).toEqual({
      id: orgA,
      name: `A ${tag}`,
      slug: slugA,
    });
    expect((await setOrganizationSlug(db, orgA, `${slugA}-x`))?.slug).toBe(`${slugA}-x`);
    expect((await setOrganizationSlug(db, orgA, null))?.slug).toBeNull();
  });

  it('returns null for an unknown organization', async () => {
    expect(await setOrganizationSlug(db, randomUUID(), slugB)).toBeNull();
  });

  it("refuses another organization's address and leaves both unchanged", async () => {
    await setOrganizationSlug(db, orgA, slugA);
    await expect(setOrganizationSlug(db, orgB, slugA)).rejects.toBeInstanceOf(SlugTakenError);
    const rows = await db.organization.findMany({
      where: { id: { in: [orgA, orgB] } },
      select: { id: true, slug: true },
    });
    expect(Object.fromEntries(rows.map((r) => [r.id, r.slug]))).toEqual({
      [orgA]: slugA,
      [orgB]: null,
    });
    await expect(
      createOrganization(db, {
        name: `Dup ${tag}`,
        timezone: 'UTC',
        slug: slugA,
        ownerUserId: carol.id,
      }),
    ).rejects.toBeInstanceOf(SlugTakenError);
    expect(await db.organization.count({ where: { name: `Dup ${tag}` } })).toBe(0);
  });

  it.each(['Upper', 'ab', '-abc', 'abc-', 'ab--cd', 'ab_cd', 'a'.repeat(41)])(
    'the database refuses the malformed address %j',
    async (slug) => {
      await expect(
        db.organization.update({ where: { id: orgB }, data: { slug } }),
      ).rejects.toThrow();
    },
  );

  it('org:create with a taken address invites nobody and creates nothing', async () => {
    await setOrganizationSlug(db, orgA, slugA);
    const email = newEmail('slug-taken');
    const before = emails.sent.length;
    await expect(
      createOrganizationWithOwner(
        { db, auth, sender: emails },
        {
          name: `Taken ${tag}`,
          timezone: 'UTC',
          slug: slugA,
          ownerEmail: email,
          ownerName: 'Owner',
        },
      ),
    ).rejects.toBeInstanceOf(SlugTakenError);
    expect(emails.sent.length).toBe(before);
    expect(await db.user.count({ where: { email } })).toBe(0);
    expect(await db.organization.count({ where: { name: `Taken ${tag}` } })).toBe(0);
  });

  it('org:create gives the new organization its address', async () => {
    const result = await createOrganizationWithOwner(
      { db, auth, sender: emails },
      { name: `With slug ${tag}`, timezone: 'UTC', slug: slugB, ownerEmail: userEmails[0]! },
    );
    orgIds.push(result.organization.id);
    expect(result.organization.slug).toBe(slugB);
  });

  it('org:create without --slug makes the address from the name, adding -2 when taken', async () => {
    const name = `Caf\u00e9 Tours ${tag.slice(0, 8)}`;
    const base = `cafe-tours-${tag.slice(0, 8)}`;
    const first = await createOrganizationWithOwner(
      { db, auth, sender: emails },
      { name, timezone: 'UTC', ownerEmail: userEmails[0]! },
    );
    orgIds.push(first.organization.id);
    expect(first.organization.slug).toBe(base);
    const second = await createOrganizationWithOwner(
      { db, auth, sender: emails },
      { name, timezone: 'UTC', ownerEmail: userEmails[0]! },
    );
    orgIds.push(second.organization.id);
    expect(second.organization.slug).toBe(`${base}-2`);
    // A free address after a gap is found too: -3 taken by hand, so the next is -4.
    await setOrganizationSlug(db, orgB, `${base}-3`);
    expect(await availableSlug(db, name)).toBe(`${base}-4`);
    await setOrganizationSlug(db, orgB, null);
  });

  it('org:create without --slug tries the next address when one is taken at the same moment', async () => {
    const name = `Race ${tag.slice(0, 8)}`;
    const created = await Promise.all(
      [1, 2, 3].map(() =>
        createOrganizationWithOwner(
          { db, auth, sender: emails },
          { name, timezone: 'UTC', ownerEmail: userEmails[0]! },
        ),
      ),
    );
    orgIds.push(...created.map((c) => c.organization.id));
    const base = `race-${tag.slice(0, 8)}`;
    expect(created.map((c) => c.organization.slug).sort()).toEqual([
      base,
      `${base}-2`,
      `${base}-3`,
    ]);
  });
});
