import { randomUUID } from 'node:crypto';
import {
  createCredentialUser,
  InvalidPasswordLengthError,
  UserAlreadyExistsError,
} from '@agova/auth';
import { meResponseSchema } from '@agova/validation';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Invite-only sign-up (security review M2, ADR-0009): public sign-up is disabled and accounts
// are created by the operator command through createCredentialUser.
const db = integrationDb();
const { app, auth } = buildTestApp({ db });
const tag = randomUUID();
const emails: string[] = [];

function newEmail(prefix: string): string {
  const email = `${prefix}-${tag}@example.test`;
  emails.push(email);
  return email;
}

afterAll(async () => {
  await db.user.deleteMany({ where: { email: { in: emails } } });
  await db.$disconnect();
});

describe('public sign-up', () => {
  it('is rejected and creates no user', async () => {
    const email = newEmail('public');
    const res = await request(app)
      .post('/api/auth/sign-up/email')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ email, password: `Pw-${randomUUID()}`, name: 'Public' });
    expect(res.status).toBe(400);
    expect((res.body as { code?: string }).code).toBe('EMAIL_PASSWORD_SIGN_UP_DISABLED');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await db.user.count({ where: { email } })).toBe(0);
  });
});

describe('createCredentialUser', () => {
  it('creates an account that can sign in and reach /api/v1/me', async () => {
    const email = newEmail('invited');
    const password = `Pw-${randomUUID()}`;
    const created = await createCredentialUser(auth, {
      email,
      name: 'Invited',
      password,
      emailVerified: true,
    });
    expect(created.email).toBe(email);

    const account = await db.account.findFirstOrThrow({ where: { userId: created.id } });
    expect(account.providerId).toBe('credential');
    expect(account.password).not.toBe(password);

    const signIn = await request(app)
      .post('/api/auth/sign-in/email')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ email, password });
    expect(signIn.status).toBe(200);
    const cookie = (signIn.headers['set-cookie'] as unknown as string[])
      .find((h) => h.startsWith('better-auth.session_token='))
      ?.split(';')[0];
    const me = await request(app)
      .get('/api/v1/me')
      .set('cookie', cookie ?? '');
    expect(meResponseSchema.parse(me.body).user.id).toBe(created.id);
  });

  it('normalizes the email to lowercase', async () => {
    const email = newEmail('mixedcase');
    const created = await createCredentialUser(auth, {
      email: `  ${email.toUpperCase()} `,
      name: 'Mixed',
      password: `Pw-${randomUUID()}`,
    });
    expect(created.email).toBe(email);
  });

  it('rejects a duplicate email without creating a second user', async () => {
    const email = newEmail('duplicate');
    await createCredentialUser(auth, { email, name: 'First', password: `Pw-${randomUUID()}` });
    await expect(
      createCredentialUser(auth, { email, name: 'Second', password: `Pw-${randomUUID()}` }),
    ).rejects.toThrow(UserAlreadyExistsError);
    expect(await db.user.count({ where: { email } })).toBe(1);
  });

  it('rejects a password shorter than 8 characters and creates nothing', async () => {
    const email = newEmail('short');
    await expect(
      createCredentialUser(auth, { email, name: 'Short', password: 'short' }),
    ).rejects.toThrow(InvalidPasswordLengthError);
    expect(await db.user.count({ where: { email } })).toBe(0);
  });
});
