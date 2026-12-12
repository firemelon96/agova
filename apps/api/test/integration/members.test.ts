import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { EmailSendError } from '@agova/notifications';
import {
  errorResponseSchema,
  memberResponseSchema,
  membersResponseSchema,
  organizationResponseSchema,
  type Member,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MEMBER_ADDITIONS_PER_HOUR,
  MEMBER_EMAILS_PER_ADDRESS_PER_HOUR,
  reserveMemberEmail,
} from '../../src/organizations/members';
import { RECENT_SIGN_IN_SECONDS } from '../../src/organizations/recent-sign-in';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Managing members (ADR-0012 step 2) against real PostgreSQL.
//   Org A: owner, admin, staff.   Org B: ownerB, staffB.   outsider: no organization.
const db = integrationDb();
const support = { name: 'Kumpas Support Test', email: 'support@example.test' };
const { app, auth, emails, logs } = buildTestApp({ db, support });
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
  email: string;
  name: string;
  cookie: string;
}

async function signIn(email: string, pw: string): Promise<string> {
  const res = await request(app)
    .post('/api/auth/sign-in/email')
    .set('x-forwarded-for', nextClientIp())
    .set('origin', WEB_ORIGIN)
    .send({ email, password: pw });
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
  return { id, email, name, cookie: await signIn(email, password) };
}

let owner: Person, admin: Person, staff: Person, ownerB: Person, staffB: Person, outsider: Person;
let orgA: string;
let orgB: string;

async function join(organizationId: string, who: Person, role: 'ADMIN' | 'STAFF') {
  await db.membership.create({ data: { organizationId, userId: who.id, role } });
}

beforeAll(async () => {
  owner = await person('owner');
  admin = await person('admin');
  staff = await person('staff');
  ownerB = await person('ownerb');
  staffB = await person('staffb');
  outsider = await person('outsider');
  orgA = (
    await createOrganization(db, { name: `A ${tag}`, timezone: 'UTC', ownerUserId: owner.id })
  ).id;
  orgB = (
    await createOrganization(db, { name: `B ${tag}`, timezone: 'UTC', ownerUserId: ownerB.id })
  ).id;
  orgIds.push(orgA, orgB);
  await join(orgA, admin, 'ADMIN');
  await join(orgA, staff, 'STAFF');
  await join(orgB, staffB, 'STAFF');
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const base = (org: string) => `/api/v1/organizations/${org}/members`;

function list(who: Person, org = orgA) {
  return request(app).get(base(org)).set('cookie', who.cookie);
}
function add(who: Person, body: object, org = orgA, appUnderTest = app) {
  return request(appUnderTest)
    .post(base(org))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}
function patch(who: Person, membershipId: string, role: string, org = orgA) {
  return request(app)
    .patch(`${base(org)}/${membershipId}`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send({ role });
}
function remove(who: Person, membershipId: string, org = orgA) {
  return request(app)
    .delete(`${base(org)}/${membershipId}`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie);
}
function resend(who: Person, membershipId: string, org = orgA) {
  return request(app)
    .post(`${base(org)}/${membershipId}/resend-invitation`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie);
}

async function membershipOf(org: string, who: { id: string }): Promise<string> {
  const row = await db.membership.findUniqueOrThrow({
    where: { organizationId_userId: { organizationId: org, userId: who.id } },
  });
  return row.id;
}

async function membersAs(who: Person, org = orgA): Promise<Member[]> {
  const res = await list(who, org);
  expect(res.status).toBe(200);
  return membersResponseSchema.parse(res.body).members;
}

function codeOf(res: request.Response) {
  return errorResponseSchema.parse(res.body).error.code;
}

describe('GET /organizations/:id', () => {
  it('returns the member’s own membership id and permissions', async () => {
    const res = await request(app).get(`/api/v1/organizations/${orgA}`).set('cookie', staff.cookie);
    const body = organizationResponseSchema.parse(res.body);
    expect(body.membershipId).toBe(await membershipOf(orgA, staff));
    expect(body.permissions).toEqual(['organization:view', 'bookings:manage', 'customers:manage']);
  });
});

describe('GET members', () => {
  it('lists owner first, with what the owner may do to each member', async () => {
    const members = await membersAs(owner);
    expect(members.map((m) => [m.email, m.role, m.isYou, m.canChangeRole, m.canRemove])).toEqual([
      [owner.email, 'OWNER', true, false, false],
      [admin.email, 'ADMIN', false, true, true],
      [staff.email, 'STAFF', false, true, true],
    ]);
    expect(members.every((m) => m.status === 'active')).toBe(true);
  });

  it('shows an admin they may remove staff and leave, but not touch the owner or roles', async () => {
    const members = await membersAs(admin);
    expect(members.map((m) => [m.role, m.canChangeRole, m.canRemove])).toEqual([
      ['OWNER', false, false],
      ['ADMIN', false, true],
      ['STAFF', false, true],
    ]);
  });

  it('is refused to staff (403) and hidden from non-members (404)', async () => {
    expect((await list(staff)).status).toBe(403);
    const res = await list(ownerB);
    expect(res.status).toBe(404);
    expect(codeOf(res)).toBe('NOT_FOUND');
  });

  it('never returns password data', async () => {
    const res = await list(owner);
    expect(JSON.stringify(res.body)).not.toMatch(/password|providerId|accounts/);
  });
});

describe('POST members', () => {
  it('adds an existing account at once and emails them a link to the organization', async () => {
    const res = await add(admin, {
      email: outsider.email.toUpperCase(),
      name: 'Ignored',
      role: 'STAFF',
    });
    expect(res.status).toBe(201);
    const { member, emailSent } = memberResponseSchema.parse(res.body);
    expect(member).toMatchObject({
      email: outsider.email,
      name: outsider.name,
      role: 'STAFF',
      status: 'active',
    });
    expect(emailSent).toBe(true);
    const email = emails.sent.at(-1);
    expect(email?.to).toBe(outsider.email);
    expect(email?.subject).toBe(`You were added to A ${tag} on Kumpas`);
    expect(email?.text).toContain(`Admin Person added you to A ${tag} on Kumpas as staff.`);
    expect(email?.text.split('\n')).toContain(`${WEB_ORIGIN}/o/${orgA}`);
    const row = await db.membership.findUniqueOrThrow({ where: { id: member.membershipId } });
    expect(row.addedById).toBe(admin.id);
  });

  it('refuses someone who is already a member with 409', async () => {
    const res = await add(owner, { email: staff.email, name: 'Staff', role: 'STAFF' });
    expect(res.status).toBe(409);
    expect(codeOf(res)).toBe('CONFLICT');
  });

  it('invites a new person by email that names the organization and the inviter', async () => {
    const email = newEmail('new-admin');
    const res = await add(owner, { email, name: 'New Admin', role: 'ADMIN' });
    expect(res.status).toBe(201);
    const { member } = memberResponseSchema.parse(res.body);
    expect(member).toMatchObject({ email, role: 'ADMIN', status: 'invited' });
    const sent = emails.sent.at(-1);
    expect(sent?.to).toBe(email);
    expect(sent?.subject).toBe(`Join A ${tag} on Kumpas`);
    expect(sent?.text).toContain(`Owner Person invited you to join A ${tag} on Kumpas`);
  });

  it('lets the invited person set a password and then see the organization', async () => {
    const email = newEmail('accepts');
    expect((await add(admin, { email, name: 'Accepts', role: 'STAFF' })).status).toBe(201);
    const link = new URL(/https?:\/\/\S+/.exec(emails.sent.at(-1)?.text ?? '')?.[0] ?? '');
    const redirect = await request(app).get(`${link.pathname}${link.search}`);
    const token = new URL(String(redirect.headers['location']), WEB_ORIGIN).searchParams.get(
      'token',
    );
    const newPw = `Pw-${randomUUID()}`;
    const reset = await request(app)
      .post('/api/auth/reset-password')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ token, newPassword: newPw });
    expect(reset.status).toBe(200);
    const cookie = await signIn(email, newPw);
    const orgs = await request(app).get('/api/v1/organizations').set('cookie', cookie);
    expect(orgs.body).toEqual({ organizations: [{ id: orgA, name: `A ${tag}`, role: 'STAFF' }] });
    const accepted = (await membersAs(owner)).find((m) => m.email === email);
    expect(accepted?.status).toBe('active');
  });

  it.each([
    ['an admin adding an admin', () => admin, 'ADMIN'],
    ['staff adding staff', () => staff, 'STAFF'],
  ])('refuses %s with 403', async (_label, who, role) => {
    const res = await add(who(), { email: newEmail('refused'), name: 'X', role });
    expect(res.status).toBe(403);
    expect(await db.user.count({ where: { email: { startsWith: 'refused-' } } })).toBe(0);
  });

  it.each([
    [{ email: 'not-an-email', name: 'X', role: 'STAFF' }, 'Enter a valid email address.'],
    [{ email: 'a@example.test', name: ' ', role: 'STAFF' }, 'Enter their name.'],
    [{ email: 'a@example.test', name: 'X', role: 'OWNER' }, undefined],
  ])('refuses an invalid body %j with 400', async (body, message) => {
    const res = await add(owner, body);
    expect(res.status).toBe(400);
    if (message) expect(errorResponseSchema.parse(res.body).error.message).toBe(message);
  });

  it('cannot add to another organization', async () => {
    expect(
      (await add(owner, { email: newEmail('x'), name: 'X', role: 'STAFF' }, orgB)).status,
    ).toBe(404);
  });

  it('refuses a cross-site request (Origin check)', async () => {
    const res = await request(app)
      .post(base(orgA))
      .set('origin', 'https://evil.example')
      .set('cookie', owner.cookie)
      .send({ email: newEmail('csrf'), name: 'X', role: 'STAFF' });
    expect(res.status).toBe(403);
  });

  it('still adds the member when the email fails, and says so', async () => {
    const failing = buildTestApp({
      db,
      emailSender: { send: () => Promise.reject(new EmailSendError('Provider down', 503)) },
    }).app;
    const res = await add(
      ownerB,
      { email: outsider.email, name: 'X', role: 'STAFF' },
      orgB,
      failing,
    );
    expect(res.status).toBe(201);
    expect(memberResponseSchema.parse(res.body).emailSent).toBe(false);
    await db.membership.delete({
      where: { id: memberResponseSchema.parse(res.body).member.membershipId },
    });
  });

  it('does not write member emails to the logs', () => {
    expect(logs()).toContain('membership.added');
    expect(logs()).not.toContain(outsider.email);
  });
});

describe('PATCH members/:membershipId', () => {
  it('lets the owner change staff to admin and back', async () => {
    const id = await membershipOf(orgA, staff);
    expect(memberResponseSchema.parse((await patch(owner, id, 'ADMIN')).body).member.role).toBe(
      'ADMIN',
    );
    expect(memberResponseSchema.parse((await patch(owner, id, 'STAFF')).body).member.role).toBe(
      'STAFF',
    );
  });

  it('refuses an admin changing roles, anyone changing the owner, and changing your own role', async () => {
    expect((await patch(admin, await membershipOf(orgA, staff), 'ADMIN')).status).toBe(403);
    expect((await patch(admin, await membershipOf(orgA, admin), 'STAFF')).status).toBe(403);
    expect((await patch(owner, await membershipOf(orgA, owner), 'ADMIN')).status).toBe(403);
    expect((await patch(owner, await membershipOf(orgA, staff), 'OWNER')).status).toBe(400);
  });

  it('answers 404 for a membership of another organization', async () => {
    const otherOrgsMember = await membershipOf(orgB, staffB);
    expect((await patch(owner, otherOrgsMember, 'ADMIN')).status).toBe(404);
    expect((await patch(owner, 'not-a-uuid', 'ADMIN')).status).toBe(404);
    // Through B's path, A's owner is not a member at all.
    expect((await patch(owner, otherOrgsMember, 'ADMIN', orgB)).status).toBe(404);
    expect((await db.membership.findUniqueOrThrow({ where: { id: otherOrgsMember } })).role).toBe(
      'STAFF',
    );
  });
});

describe('DELETE members/:membershipId', () => {
  it('protects the owner: nobody removes them and they cannot leave', async () => {
    const ownerId = await membershipOf(orgA, owner);
    for (const who of [owner, admin, staff]) {
      expect((await remove(who, ownerId)).status).toBe(403);
    }
    expect(await db.membership.count({ where: { id: ownerId } })).toBe(1);
  });

  it('refuses staff removing others and an admin removing an admin', async () => {
    const helper = await person('helper');
    await join(orgA, helper, 'ADMIN');
    expect((await remove(admin, await membershipOf(orgA, helper))).status).toBe(403);
    expect((await remove(staff, await membershipOf(orgA, admin))).status).toBe(403);
    expect((await remove(owner, await membershipOf(orgA, helper))).status).toBe(204);
  });

  it('answers 404 for a membership of another organization and leaves it alone', async () => {
    const otherOrgsMember = await membershipOf(orgB, staffB);
    expect((await remove(owner, otherOrgsMember)).status).toBe(404);
    expect(await db.membership.count({ where: { id: otherOrgsMember } })).toBe(1);
  });

  it('lets an admin remove staff, and staff leave on their own', async () => {
    const extra = await person('extra');
    await join(orgA, extra, 'STAFF');
    expect((await remove(admin, await membershipOf(orgA, extra))).status).toBe(204);

    const ownId = organizationResponseSchema.parse(
      (await request(app).get(`/api/v1/organizations/${orgB}`).set('cookie', staffB.cookie)).body,
    ).membershipId;
    expect((await remove(staffB, ownId, orgB)).status).toBe(204);
    expect(
      (await request(app).get(`/api/v1/organizations/${orgB}`).set('cookie', staffB.cookie)).status,
    ).toBe(404);
  });
});

describe('removing or demoting an admin (owner decision, 2026-12-08)', () => {
  /** A new organization per test: making its owner's session stale must not touch the others. */
  async function teamOf(prefix: string) {
    const boss = await person(`${prefix}boss`);
    const deputy = await person(`${prefix}deputy`);
    const org = (
      await createOrganization(db, {
        name: `Team ${prefix} ${tag}`,
        timezone: 'Asia/Manila',
        ownerUserId: boss.id,
      })
    ).id;
    orgIds.push(org);
    await join(org, deputy, 'ADMIN');
    return { boss, deputy, org };
  }
  async function makeStale(who: Person) {
    const old = new Date(Date.now() - (RECENT_SIGN_IN_SECONDS + 60) * 1000);
    await db.session.updateMany({ where: { userId: who.id }, data: { createdAt: old } });
  }
  const mailTo = (who: { email: string }) => emails.sent.filter((m) => m.to === who.email);
  /** Long enough for an email sent after the answer to have been sent. */
  const settle = () => new Promise((r) => setTimeout(r, 100));

  it('emails an admin made staff: who did it, when, and what to do if unexpected', async () => {
    const { boss, deputy, org } = await teamOf('demote');
    const res = await patch(boss, await membershipOf(org, deputy), 'STAFF', org);
    expect(res.status).toBe(200);
    await expect.poll(() => mailTo(deputy).length).toBe(1);
    const mail = mailTo(deputy)[0]!;
    expect(mail.subject).toBe(`You are now staff in Team demote ${tag} on Kumpas`);
    expect(mail.text).toContain(`${boss.name} changed your role in Team demote ${tag}`);
    expect(mail.text).toContain('from admin to staff on');
    expect(mail.text).toContain('(Asia/Manila)');
    expect(mail.text).toContain(`/o/${org}`);
    expect(mail.text).toContain(`contact ${boss.name} directly`);
    // AGOVA's support contact, from the settings (owner decision, 2026-12-08).
    expect(mail.text).toContain(
      'If you need help, contact Kumpas support: Kumpas Support Test (support@example.test).',
    );
    // Made admin again: no email for a promotion.
    expect((await patch(boss, await membershipOf(org, deputy), 'ADMIN', org)).status).toBe(200);
    await settle();
    expect(mailTo(deputy)).toHaveLength(1);
  });

  it('emails an admin who was removed', async () => {
    const { boss, deputy, org } = await teamOf('remove');
    expect((await remove(boss, await membershipOf(org, deputy), org)).status).toBe(204);
    await expect.poll(() => mailTo(deputy).length).toBe(1);
    const mail = mailTo(deputy)[0]!;
    expect(mail.subject).toBe(`You were removed from Team remove ${tag} on Kumpas`);
    expect(mail.text).toContain(`${boss.name} removed you from Team remove ${tag}`);
    expect(mail.text).toContain('Forgot password');
    await expect.poll(() => logs()).toContain('"event":"email.sent"');
    expect(logs()).not.toContain(deputy.email);
  });

  it('needs a recent sign-in to remove or demote an admin, and changes nothing without one', async () => {
    const { boss, deputy, org } = await teamOf('stale');
    const crew = await person('stalecrew');
    await join(org, crew, 'STAFF');
    await makeStale(boss);
    const deputyId = await membershipOf(org, deputy);

    const demote = await patch(boss, deputyId, 'STAFF', org);
    expect(demote.status).toBe(403);
    expect(codeOf(demote)).toBe('REAUTH_REQUIRED');
    expect(errorResponseSchema.parse(demote.body).error.message).toMatch(
      /then change this admin’s role/,
    );
    const removal = await remove(boss, deputyId, org);
    expect(removal.status).toBe(403);
    expect(codeOf(removal)).toBe('REAUTH_REQUIRED');
    expect(errorResponseSchema.parse(removal.body).error.message).toMatch(/then remove this admin/);
    expect((await db.membership.findUniqueOrThrow({ where: { id: deputyId } })).role).toBe('ADMIN');
    await settle();
    expect(mailTo(deputy)).toHaveLength(0);

    // Staff changes do not need one.
    const crewId = await membershipOf(org, crew);
    expect((await patch(boss, crewId, 'ADMIN', org)).status).toBe(200);
    expect((await patch(boss, crewId, 'STAFF', org)).status).toBe(403);
    expect((await remove(boss, crewId, org)).status).toBe(403);
  });

  it('lets an admin leave on their own without a recent sign-in or an email', async () => {
    const { deputy, org } = await teamOf('leave');
    await makeStale(deputy);
    expect((await remove(deputy, await membershipOf(org, deputy), org)).status).toBe(204);
    await settle();
    expect(mailTo(deputy)).toHaveLength(0);
  });

  it('does not email an admin whose address is not verified', async () => {
    const { boss, org } = await teamOf('unverified');
    const email = newEmail('pendingadmin');
    const { id } = await createCredentialUser(auth, {
      email,
      password,
      name: 'Unverified Deputy',
      emailVerified: false,
    });
    await db.membership.create({ data: { organizationId: org, userId: id, role: 'ADMIN' } });
    expect((await remove(boss, await membershipOf(org, { id }), org)).status).toBe(204);
    await expect.poll(() => logs()).toContain('"event":"membership.admin_not_notified"');
    expect(mailTo({ email })).toHaveLength(0);
    expect(logs()).not.toContain(email);
  });

  it('keeps the change when the email cannot be sent, and logs it', async () => {
    const failing = buildTestApp({
      db,
      emailSender: { send: () => Promise.reject(new EmailSendError('Provider down', 503)) },
    });
    const { boss, deputy, org } = await teamOf('mailfail');
    const res = await request(failing.app)
      .delete(`${base(org)}/${await membershipOf(org, deputy)}`)
      .set('origin', WEB_ORIGIN)
      .set('cookie', boss.cookie);
    expect(res.status).toBe(204);
    expect(await db.membership.count({ where: { organizationId: org, userId: deputy.id } })).toBe(
      0,
    );
    await expect.poll(() => failing.logs()).toContain('"event":"email.retry_scheduled"');
  });
});

describe('POST members/:membershipId/resend-invitation', () => {
  it('sends a new link to a member who has not accepted', async () => {
    const email = newEmail('pending');
    const { member } = memberResponseSchema.parse(
      (await add(owner, { email, name: 'Pending', role: 'STAFF' })).body,
    );
    expect(member.canResendInvitation).toBe(true);
    const before = emails.sent.length;
    const res = await resend(admin, member.membershipId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ emailSent: true });
    expect(emails.sent.length).toBe(before + 1);
    expect(emails.sent.at(-1)?.subject).toBe(`Join A ${tag} on Kumpas`);
  });

  it('refuses a member who has accepted (409) and staff (403)', async () => {
    const res = await resend(owner, await membershipOf(orgA, admin));
    expect(res.status).toBe(409);
    expect((await resend(staff, await membershipOf(orgA, admin))).status).toBe(403);
  });
});

describe('rate limits', () => {
  async function limiterWithOrg(prefix: string) {
    const limiter = await person(prefix);
    const org = await createOrganization(db, {
      name: `${prefix} ${tag}`,
      timezone: 'UTC',
      ownerUserId: limiter.id,
    });
    orgIds.push(org.id);
    return { limiter, orgId: org.id };
  }

  async function usedSlots(actorUserId: string, orgId: string, count: number) {
    await db.memberEmailEvent.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        actorUserId,
        organizationId: orgId,
        targetEmail: `slot${i}-${tag}@example.test`,
        kind: 'ADDED' as const,
      })),
    });
  }

  it(`refuses more than ${MEMBER_ADDITIONS_PER_HOUR} additions per person per hour`, async () => {
    const { limiter, orgId } = await limiterWithOrg('limiter');
    await usedSlots(limiter.id, orgId, MEMBER_ADDITIONS_PER_HOUR);
    const res = await add(limiter, { email: outsider.email, name: 'X', role: 'STAFF' }, orgId);
    expect(res.status).toBe(429);
    expect(codeOf(res)).toBe('RATE_LIMITED');
    expect(await db.membership.count({ where: { organizationId: orgId } })).toBe(1);
  });

  it('keeps counting additions after the member is removed', async () => {
    const { limiter, orgId } = await limiterWithOrg('remover');
    const { member } = memberResponseSchema.parse(
      (await add(limiter, { email: outsider.email, name: 'X', role: 'STAFF' }, orgId)).body,
    );
    expect((await remove(limiter, member.membershipId, orgId)).status).toBe(204);
    expect(await db.memberEmailEvent.count({ where: { actorUserId: limiter.id } })).toBe(1);
  });

  it('allows only one of several parallel additions at the last free slot', async () => {
    const { limiter, orgId } = await limiterWithOrg('racer');
    await usedSlots(limiter.id, orgId, MEMBER_ADDITIONS_PER_HOUR - 1);
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        add(limiter, { email: newEmail(`race${i}`), name: 'Racer', role: 'STAFF' }, orgId),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 429, 429, 429, 429]);
  });

  it('takes a per-person lock, so the count and the insert cannot interleave', async () => {
    const { limiter, orgId } = await limiterWithOrg('locker');
    const membership = await db.membership.findFirstOrThrow({
      where: { organizationId: orgId },
      select: {
        id: true,
        role: true,
        organization: {
          select: { id: true, name: true, timezone: true, currency: true, slug: true, plan: true },
        },
      },
    });
    const actor = { userId: limiter.id, name: limiter.name, email: limiter.email, membership };
    let released = 0;
    // Hold the same advisory lock for 400 ms in another transaction.
    const holder = db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${limiter.id}, 0))`;
      await tx.$executeRaw`SELECT pg_sleep(0.4)`;
      released = Date.now();
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await reserveMemberEmail(db, actor, `lock-${tag}@example.test`, 'ADDED');
    const reserved = Date.now();
    await holder;
    expect(released).toBeGreaterThan(0);
    expect(reserved).toBeGreaterThanOrEqual(released);
  });

  it(`sends one address at most ${MEMBER_EMAILS_PER_ADDRESS_PER_HOUR} member emails per hour`, async () => {
    const email = newEmail('flooded');
    const { member } = memberResponseSchema.parse(
      (await add(owner, { email, name: 'Flooded', role: 'STAFF' })).body,
    );
    for (let i = 1; i < MEMBER_EMAILS_PER_ADDRESS_PER_HOUR; i++) {
      expect((await resend(owner, member.membershipId)).status).toBe(200);
    }
    const res = await resend(admin, member.membershipId);
    expect(res.status).toBe(429);
    expect(errorResponseSchema.parse(res.body).error.message).toContain('emailed several times');
  });
});

describe('names in emails', () => {
  it('refuses a name with line breaks', async () => {
    const res = await add(owner, {
      email: newEmail('crlf'),
      name: 'Ana\r\nOpen https://evil.example',
      role: 'STAFF',
    });
    expect(res.status).toBe(400);
  });

  it('flattens an inviter name with invisible direction characters', async () => {
    // The database refuses line breaks in names (user_name_check), but not every character the
    // emails flatten, such as a right-to-left override saved before the hooks existed.
    await db.user.update({
      where: { id: admin.id },
      data: { name: 'Admin\u202Eevil' },
    });
    try {
      const email = newEmail('flat');
      expect((await add(admin, { email, name: 'Flat', role: 'STAFF' })).status).toBe(201);
      const text = emails.sent.at(-1)?.text ?? '';
      expect(text).toContain('Admin evil invited you to join');
      expect(text).not.toContain('\u202E');
    } finally {
      await db.user.update({ where: { id: admin.id }, data: { name: admin.name } });
    }
  });

  it('creates invited accounts without a password or any sign-in method', async () => {
    const email = newEmail('nopassword');
    expect((await add(owner, { email, name: 'No Password', role: 'STAFF' })).status).toBe(201);
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    expect(await db.account.count({ where: { userId: user.id } })).toBe(0);
    expect(user.emailVerified).toBe(false);
  });
});
