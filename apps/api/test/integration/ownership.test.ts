import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { EmailSendError } from '@agova/notifications';
import {
  errorResponseSchema,
  membersResponseSchema,
  organizationResponseSchema,
  transferOwnershipResponseSchema,
  type OrganizationRole,
} from '@agova/validation';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findMembership, createOrganization } from '../../src/organizations/service';
import { RECENT_SIGN_IN_SECONDS, transferOwnership } from '../../src/organizations/ownership';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Transferring ownership (ADR-0012 step 3) against real PostgreSQL. Each scenario gets its own
// organization, because a successful transfer changes who may do what.
const db = integrationDb();
const { app, auth, emails, logs } = buildTestApp({ db });
const tag = randomUUID();
const password = `Pw-${randomUUID()}`;
const userEmails: string[] = [];
const orgIds: string[] = [];
let counter = 0;

interface Person {
  id: string;
  email: string;
  name: string;
  cookie: string;
}

interface Org {
  id: string;
  name: string;
  owner: Person;
  admin: Person;
  staff: Person;
}

function newEmail(prefix: string): string {
  const email = `${prefix}-${++counter}-${tag}@example.test`;
  userEmails.push(email);
  return email;
}

async function signIn(email: string): Promise<string> {
  const res = await request(app)
    .post('/api/auth/sign-in/email')
    .set('x-forwarded-for', nextClientIp())
    .set('origin', WEB_ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  const cookie = setCookie.find((h) => h.startsWith('better-auth.session_token='));
  if (!cookie) throw new Error('No session cookie');
  return cookie.split(';')[0] ?? '';
}

async function person(prefix: string): Promise<Person> {
  const email = newEmail(prefix);
  const name = `${prefix[0]?.toUpperCase()}${prefix.slice(1)} Person`;
  const { id } = await createCredentialUser(auth, { email, password, name, emailVerified: true });
  return { id, email, name, cookie: await signIn(email) };
}

async function newOrg(): Promise<Org> {
  const [owner, admin, staff] = await Promise.all([
    person('owner'),
    person('admin'),
    person('staff'),
  ]);
  const name = `Org ${counter} ${tag}`;
  const { id } = await createOrganization(db, { name, timezone: 'UTC', ownerUserId: owner.id });
  orgIds.push(id);
  await db.membership.createMany({
    data: [
      { organizationId: id, userId: admin.id, role: 'ADMIN' },
      { organizationId: id, userId: staff.id, role: 'STAFF' },
    ],
  });
  return { id, name, owner, admin, staff };
}

async function membershipOf(org: string, who: { id: string }): Promise<string> {
  const row = await db.membership.findUniqueOrThrow({
    where: { organizationId_userId: { organizationId: org, userId: who.id } },
  });
  return row.id;
}

async function rolesOf(org: string): Promise<Record<string, OrganizationRole>> {
  const rows = await db.membership.findMany({ where: { organizationId: org } });
  return Object.fromEntries(rows.map((row) => [row.userId, row.role]));
}

function transfer(who: Person, org: string, membershipId: string, appUnderTest: Express = app) {
  return request(appUnderTest)
    .post(`/api/v1/organizations/${org}/ownership`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send({ membershipId });
}

function codeOf(res: request.Response) {
  return errorResponseSchema.parse(res.body).error.code;
}

/** Makes every session of the person look older than the recent sign-in window. */
async function ageSessions(who: Person) {
  const old = new Date(Date.now() - (RECENT_SIGN_IN_SECONDS + 60) * 1000);
  await db.session.updateMany({ where: { userId: who.id }, data: { createdAt: old } });
}

let org: Org;
let other: Org;

beforeAll(async () => {
  org = await newOrg();
  other = await newOrg();
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

describe('who may transfer', () => {
  it('refuses admins and staff (403) and hides the organization from non-members (404)', async () => {
    const target = await membershipOf(org.id, org.staff);
    const asAdmin = await transfer(org.admin, org.id, target);
    expect(asAdmin.status).toBe(403);
    expect(codeOf(asAdmin)).toBe('FORBIDDEN');
    const asStaff = await transfer(org.staff, org.id, await membershipOf(org.id, org.admin));
    expect(asStaff.status).toBe(403);
    const asOutsider = await transfer(other.owner, org.id, target);
    expect(asOutsider.status).toBe(404);
    expect(codeOf(asOutsider)).toBe('NOT_FOUND');
    expect((await rolesOf(org.id))[org.owner.id]).toBe('OWNER');
  });

  it('refuses a cross-site request (Origin check)', async () => {
    const res = await request(app)
      .post(`/api/v1/organizations/${org.id}/ownership`)
      .set('origin', 'https://evil.example')
      .set('cookie', org.owner.cookie)
      .send({ membershipId: await membershipOf(org.id, org.admin) });
    expect(res.status).toBe(403);
    expect((await rolesOf(org.id))[org.owner.id]).toBe('OWNER');
  });
});

describe('whom ownership can go to', () => {
  it('refuses a malformed id (400) and yourself (400)', async () => {
    const malformed = await transfer(org.owner, org.id, 'not-a-uuid');
    expect(malformed.status).toBe(400);
    const self = await transfer(org.owner, org.id, await membershipOf(org.id, org.owner));
    expect(self.status).toBe(400);
    expect(codeOf(self)).toBe('BAD_REQUEST');
  });

  it('answers 404 for a member of another organization and changes nothing', async () => {
    const res = await transfer(org.owner, org.id, await membershipOf(other.id, other.staff));
    expect(res.status).toBe(404);
    expect((await rolesOf(other.id))[other.staff.id]).toBe('STAFF');
    expect((await rolesOf(org.id))[org.owner.id]).toBe('OWNER');
  });

  it('refuses someone who has not accepted their invitation (409)', async () => {
    const invited = await db.user.create({
      data: { id: randomUUID(), email: newEmail('invited'), name: 'Invited Person' },
    });
    const { id } = await db.membership.create({
      data: { organizationId: org.id, userId: invited.id, role: 'STAFF' },
    });
    const res = await transfer(org.owner, org.id, id);
    expect(res.status).toBe(409);
    expect(codeOf(res)).toBe('CONFLICT');
    expect((await rolesOf(org.id))[invited.id]).toBe('STAFF');
    await db.membership.delete({ where: { id } });
  });
});

describe('recent sign-in', () => {
  it(`refuses an owner who signed in more than ${RECENT_SIGN_IN_SECONDS / 60} minutes ago`, async () => {
    const fresh = await newOrg();
    await ageSessions(fresh.owner);
    const res = await transfer(fresh.owner, fresh.id, await membershipOf(fresh.id, fresh.admin));
    expect(res.status).toBe(403);
    expect(codeOf(res)).toBe('REAUTH_REQUIRED');
    expect(await rolesOf(fresh.id)).toMatchObject({
      [fresh.owner.id]: 'OWNER',
      [fresh.admin.id]: 'ADMIN',
    });
  });

  it('cannot be refreshed through Better Auth’s update-session route', async () => {
    const fresh = await newOrg();
    await ageSessions(fresh.owner);
    await request(app)
      .post('/api/auth/update-session')
      .set('origin', WEB_ORIGIN)
      .set('cookie', fresh.owner.cookie)
      .send({ createdAt: new Date().toISOString() });
    // Using the session (which may extend it) does not make it recent either.
    await request(app).get('/api/v1/me').set('cookie', fresh.owner.cookie);
    const res = await transfer(fresh.owner, fresh.id, await membershipOf(fresh.id, fresh.admin));
    expect(codeOf(res)).toBe('REAUTH_REQUIRED');
  });

  it('accepts the same owner after signing in again', async () => {
    const fresh = await newOrg();
    await ageSessions(fresh.owner);
    const again = { ...fresh.owner, cookie: await signIn(fresh.owner.email) };
    const res = await transfer(again, fresh.id, await membershipOf(fresh.id, fresh.admin));
    expect(res.status).toBe(200);
  });
});

describe('a successful transfer', () => {
  let fresh: Org;

  beforeAll(async () => {
    fresh = await newOrg();
  });

  it('makes the member the owner and the old owner an admin, in one step', async () => {
    const before = emails.sent.length;
    const res = await transfer(fresh.owner, fresh.id, await membershipOf(fresh.id, fresh.staff));
    expect(res.status).toBe(200);
    expect(transferOwnershipResponseSchema.parse(res.body)).toEqual({ emailSent: true });
    expect(await rolesOf(fresh.id)).toEqual({
      [fresh.owner.id]: 'ADMIN',
      [fresh.admin.id]: 'ADMIN',
      [fresh.staff.id]: 'OWNER',
    });

    const sent = emails.sent.slice(before);
    const toNew = sent.find((m) => m.to === fresh.staff.email);
    const toOld = sent.find((m) => m.to === fresh.owner.email);
    expect(sent).toHaveLength(2);
    expect(toNew?.subject).toBe(`You are now the owner of ${fresh.name} on Kumpas`);
    expect(toNew?.text).toContain(`${fresh.owner.name} made you the owner`);
    expect(toOld?.subject).toBe(`You transferred ownership of ${fresh.name} on Kumpas`);
    expect(toOld?.text).toContain('If you did not do this');
    expect(toOld?.text.split('\n')).toContain(`${WEB_ORIGIN}/o/${fresh.id}`);
  });

  it('gives each of them the permissions of their new role', async () => {
    const asNew = await request(app)
      .get(`/api/v1/organizations/${fresh.id}`)
      .set('cookie', fresh.staff.cookie);
    expect(organizationResponseSchema.parse(asNew.body).permissions).toContain(
      'ownership:transfer',
    );
    const asOld = await request(app)
      .get(`/api/v1/organizations/${fresh.id}`)
      .set('cookie', fresh.owner.cookie);
    const old = organizationResponseSchema.parse(asOld.body);
    expect(old.role).toBe('ADMIN');
    expect(old.permissions).not.toContain('ownership:transfer');
  });

  it('stops the former owner from transferring again, and lets them leave now', async () => {
    const again = await transfer(fresh.owner, fresh.id, await membershipOf(fresh.id, fresh.admin));
    expect(again.status).toBe(403);
    const members = await request(app)
      .get(`/api/v1/organizations/${fresh.id}/members`)
      .set('cookie', fresh.owner.cookie);
    const me = membersResponseSchema.parse(members.body).members.find((m) => m.isYou);
    expect(me).toMatchObject({ role: 'ADMIN', canRemove: true, canTransferOwnership: false });
  });

  it('shows the new owner whom they may hand ownership to', async () => {
    const res = await request(app)
      .get(`/api/v1/organizations/${fresh.id}/members`)
      .set('cookie', fresh.staff.cookie);
    const members = membersResponseSchema.parse(res.body).members;
    expect(members.map((m) => [m.role, m.isYou, m.canTransferOwnership])).toEqual([
      ['OWNER', true, false],
      ['ADMIN', false, true],
      ['ADMIN', false, true],
    ]);
  });

  it('logs the transfer without email addresses', () => {
    expect(logs()).toContain('organization.ownership_transferred');
    expect(logs()).not.toContain(fresh.staff.email);
    expect(logs()).not.toContain(fresh.owner.email);
  });
});

describe('failures and races', () => {
  it('keeps the transfer when an email fails, and says so', async () => {
    const fresh = await newOrg();
    const failing = buildTestApp({
      db,
      emailSender: { send: () => Promise.reject(new EmailSendError('Provider down', 503)) },
    }).app;
    const res = await transfer(
      fresh.owner,
      fresh.id,
      await membershipOf(fresh.id, fresh.admin),
      failing,
    );
    expect(res.status).toBe(200);
    expect(transferOwnershipResponseSchema.parse(res.body).emailSent).toBe(false);
    expect((await rolesOf(fresh.id))[fresh.admin.id]).toBe('OWNER');
  });

  it('reports any email error as a failed send, never as a 500 after the transfer', async () => {
    const fresh = await newOrg();
    const broken = buildTestApp({
      db,
      emailSender: { send: () => Promise.reject(new TypeError('unexpected')) },
    });
    const res = await transfer(
      fresh.owner,
      fresh.id,
      await membershipOf(fresh.id, fresh.admin),
      broken.app,
    );
    expect(res.status).toBe(200);
    expect(transferOwnershipResponseSchema.parse(res.body).emailSent).toBe(false);
    expect(broken.logs()).toContain('organization.ownership_email_failed');
    expect(broken.logs()).toContain('organization.ownership_transferred');
    expect(broken.logs()).not.toContain('unexpected');
  });

  it('lets only one of two simultaneous transfers through, and never leaves two owners', async () => {
    const fresh = await newOrg();
    const [a, b] = await Promise.all([
      transfer(fresh.owner, fresh.id, await membershipOf(fresh.id, fresh.admin)),
      transfer(fresh.owner, fresh.id, await membershipOf(fresh.id, fresh.staff)),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    // The loser either saw the new role up front (403) or lost inside the transaction (409).
    expect([403, 409]).toContain(statuses[1]);
    const owners = Object.values(await rolesOf(fresh.id)).filter((role) => role === 'OWNER');
    expect(owners).toHaveLength(1);
  });

  it('refuses a transfer based on an outdated membership (409) and changes nothing', async () => {
    const fresh = await newOrg();
    // The membership as the request loaded it, before another session moved ownership away.
    const stale = await findMembership(db, fresh.id, fresh.owner.id);
    if (!stale) throw new Error('No membership');
    expect(
      (await transfer(fresh.owner, fresh.id, await membershipOf(fresh.id, fresh.admin))).status,
    ).toBe(200);

    const before = await rolesOf(fresh.id);
    await expect(
      transferOwnership(
        { db, sender: emails, webOrigin: WEB_ORIGIN },
        {
          userId: fresh.owner.id,
          name: fresh.owner.name,
          email: fresh.owner.email,
          membership: stale,
        },
        await membershipOf(fresh.id, fresh.staff),
        new Date(),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await rolesOf(fresh.id)).toEqual(before);
  });
});
