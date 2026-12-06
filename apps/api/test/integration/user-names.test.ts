import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { PERSON_NAME_MAX_LENGTH } from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Name length cap (ADR-0012 follow-up): 1–100 characters, one line, enforced by the shared
// schema, Better Auth's user hooks and a database check.
const db = integrationDb();
const { app, auth } = buildTestApp({ db });
const tag = randomUUID();
const password = `Pw-${randomUUID()}`;
const emails: string[] = [];
let orgId = '';
let ownerId = '';
let cookie = '';

function newEmail(prefix: string): string {
  const email = `${prefix}-${emails.length}-${tag}@example.test`;
  emails.push(email);
  return email;
}

beforeAll(async () => {
  const email = newEmail('names-owner');
  ownerId = (
    await createCredentialUser(auth, { email, password, name: 'Nora Names', emailVerified: true })
  ).id;
  orgId = (
    await createOrganization(db, { name: `Names ${tag}`, timezone: 'UTC', ownerUserId: ownerId })
  ).id;
  const res = await request(app)
    .post('/api/auth/sign-in/email')
    .set('x-forwarded-for', nextClientIp())
    .set('origin', WEB_ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  cookie =
    (setCookie.find((h) => h.startsWith('better-auth.session_token=')) ?? '').split(';')[0] ?? '';
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: orgId } });
  await db.user.deleteMany({ where: { email: { in: emails } } });
  await db.$disconnect();
});

describe('Better Auth update-user', () => {
  it('is closed until there is a profile page, and the name stays as it was', async () => {
    const res = await request(app)
      .post('/api/auth/update-user')
      .set('origin', WEB_ORIGIN)
      .set('cookie', cookie)
      .send({ name: 'X'.repeat(500), image: 'https://evil.example/x.png' });
    expect(res.status).toBe(404);
    const user = await db.user.findUniqueOrThrow({ where: { id: ownerId } });
    expect(user.name).toBe('Nora Names');
    expect(user.image).toBeNull();
  });
});

describe('Better Auth user hooks', () => {
  it(`create users with names up to ${PERSON_NAME_MAX_LENGTH} characters, trimmed`, async () => {
    const name = 'N'.repeat(PERSON_NAME_MAX_LENGTH);
    const user = await createCredentialUser(auth, {
      email: newEmail('names-max'),
      password,
      name: ` ${name} `,
    });
    expect(user.name).toBe(name);
  });

  it('refuse longer and multi-line names on create', async () => {
    for (const name of ['N'.repeat(PERSON_NAME_MAX_LENGTH + 1), 'Ana\nhttps://evil.example']) {
      const email = newEmail('names-bad');
      await expect(createCredentialUser(auth, { email, password, name })).rejects.toThrow(
        /Names must be 1–100 characters/,
      );
      expect(await db.user.findUnique({ where: { email } })).toBeNull();
    }
  });

  it('refuse a bad name on update', async () => {
    const ctx = await auth.$context;
    await expect(
      ctx.internalAdapter.updateUser(ownerId, { name: 'N'.repeat(PERSON_NAME_MAX_LENGTH + 1) }),
    ).rejects.toThrow(/Names must be 1–100 characters/);
    expect((await db.user.findUniqueOrThrow({ where: { id: ownerId } })).name).toBe('Nora Names');
  });
});

describe('adding a member', () => {
  it('refuses a name over the limit (400)', async () => {
    const res = await request(app)
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('origin', WEB_ORIGIN)
      .set('cookie', cookie)
      .send({
        email: newEmail('names-new'),
        name: 'N'.repeat(PERSON_NAME_MAX_LENGTH + 1),
        role: 'STAFF',
      });
    expect(res.status).toBe(400);
  });
});

describe('database check', () => {
  it('refuses over-long, multi-line and blank names written directly', async () => {
    for (const name of ['N'.repeat(PERSON_NAME_MAX_LENGTH + 1), 'Ana\nBen', 'Ana\tBen', '   ']) {
      await expect(db.user.update({ where: { id: ownerId }, data: { name } })).rejects.toThrow(
        /user_name_check/,
      );
    }
    expect((await db.user.findUniqueOrThrow({ where: { id: ownerId } })).name).toBe('Nora Names');
  });
});
