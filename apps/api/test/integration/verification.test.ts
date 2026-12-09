import { createHmac, randomUUID } from 'node:crypto';
import { createCredentialUser, inviteUser } from '@agova/auth';
import { EmailSendError, type EmailSender } from '@agova/notifications';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTestApp, nextClientIp, TEST_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Email verification (ADR-0010 slice 4) against real PostgreSQL.
const db = integrationDb();
const { app, auth, emails, logs } = buildTestApp({ db });
const tag = randomUUID();
const createdEmails: string[] = [];
const secrets: string[] = [];
const CALLBACK = '/sign-in?verified=1';

afterAll(async () => {
  await db.user.deleteMany({ where: { email: { in: createdEmails } } });
  await db.$disconnect();
});

/** Signs a JWT with HS256, without a JWT library. */
function hs256Jwt(payload: Record<string, unknown>, secret: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}`;
  const signature = createHmac('sha256', secret).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}

async function unverifiedUser(prefix: string) {
  const email = `${prefix}-${tag}@example.test`;
  createdEmails.push(email);
  const password = `Pw-${randomUUID()}`;
  secrets.push(password);
  const user = await createCredentialUser(auth, { email, name: prefix, password });
  return { ...user, password };
}

function signIn(email: string, password: string, appUnderTest = app) {
  return request(appUnderTest)
    .post('/api/auth/sign-in/email')
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({ email, password, callbackURL: CALLBACK });
}

function emailsTo(to: string) {
  return emails.sent.filter((m) => m.to === to);
}

/** The verification link in the latest email to `to`. */
function verificationLink(to: string): URL {
  const match = /https?:\/\/\S+/.exec(emailsTo(to).at(-1)?.text ?? '');
  if (!match) throw new Error(`No link in an email to ${to}`);
  const link = new URL(match[0]);
  secrets.push(link.searchParams.get('token') ?? '');
  return link;
}

/** Follows a verification link like a browser and returns the redirect target. */
async function follow(pathAndQuery: string): Promise<URL> {
  const res = await request(app).get(pathAndQuery);
  expect(res.status).toBe(302);
  return new URL(String(res.headers['location']), WEB_ORIGIN);
}

describe('sign-in with an unverified email', () => {
  it('rejects a wrong password with 401 and sends nothing', async () => {
    const user = await unverifiedUser('verify-wrong');
    const res = await signIn(user.email, `wrong-${randomUUID()}`);
    expect(res.status).toBe(401);
    expect(emailsTo(user.email)).toHaveLength(0);
  });

  it('answers the correct password with 403 EMAIL_NOT_VERIFIED and emails a link', async () => {
    const user = await unverifiedUser('verify-correct');
    const res = await signIn(user.email, user.password);
    expect(res.status).toBe(403);
    expect((res.body as { code?: string }).code).toBe('EMAIL_NOT_VERIFIED');
    expect(res.headers['set-cookie']).toBeUndefined();

    expect(emailsTo(user.email)).toHaveLength(1);
    expect(emailsTo(user.email)[0]?.subject).toBe('Verify your Kumpas email');
    const link = verificationLink(user.email);
    expect(link.origin).toBe(WEB_ORIGIN);
    expect(link.pathname).toBe('/api/auth/verify-email');
    expect(link.searchParams.get('callbackURL')).toBe(CALLBACK);
  });
});

describe('verification link', () => {
  it('verifies the email without signing in, then sign-in works', async () => {
    const user = await unverifiedUser('verify-link');
    await signIn(user.email, user.password);
    const link = verificationLink(user.email);

    const res = await request(app).get(`${link.pathname}${link.search}`);
    expect(res.status).toBe(302);
    const target = new URL(String(res.headers['location']), WEB_ORIGIN);
    expect(`${target.pathname}${target.search}`).toBe(CALLBACK);
    expect(res.headers['set-cookie']).toBeUndefined();

    const stored = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.emailVerified).toBe(true);
    expect((await signIn(user.email, user.password)).status).toBe(200);
  });

  it('rejects a tampered token and leaves the email unverified', async () => {
    const user = await unverifiedUser('verify-tampered');
    await signIn(user.email, user.password);
    const link = verificationLink(user.email);
    const token = link.searchParams.get('token') ?? '';
    link.searchParams.set('token', `${token.slice(0, -4)}AAAA`);

    const target = await follow(`${link.pathname}${link.search}`);
    expect(target.pathname).toBe('/sign-in');
    expect(target.searchParams.get('verified')).toBe('1');
    expect(target.searchParams.get('error')).toBeTruthy();
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified).toBe(false);
  });

  it('rejects an expired token', async () => {
    const user = await unverifiedUser('verify-expired');
    // A token signed like Better Auth's (an HS256 JWT with the auth secret), already expired.
    const now = Math.floor(Date.now() / 1000);
    const expired = hs256Jwt(
      { email: user.email, userId: user.id, iat: now - 7200, exp: now - 3600 },
      TEST_SECRET,
    );
    secrets.push(expired);

    const target = await follow(
      `/api/auth/verify-email?token=${expired}&callbackURL=${encodeURIComponent(CALLBACK)}`,
    );
    expect(target.searchParams.get('error')).toBeTruthy();
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified).toBe(false);

    // Control: the same signing with a future expiry is accepted, so the rejection above is
    // about expiry, not a malformed token.
    const control = await unverifiedUser('verify-control');
    const valid = hs256Jwt(
      { email: control.email, userId: control.id, iat: now, exp: now + 600 },
      TEST_SECRET,
    );
    secrets.push(valid);
    const ok = await follow(
      `/api/auth/verify-email?token=${valid}&callbackURL=${encodeURIComponent(CALLBACK)}`,
    );
    expect(ok.searchParams.get('error')).toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { id: control.id } })).emailVerified).toBe(
      true,
    );
  });
});

describe('send-verification-email endpoint', () => {
  it('is disabled (404) and sends nothing', async () => {
    const user = await unverifiedUser('verify-endpoint');
    const res = await request(app)
      .post('/api/auth/send-verification-email')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ email: user.email, callbackURL: CALLBACK });
    expect(res.status).toBe(404);
    expect(emailsTo(user.email)).toHaveLength(0);
  });
});

describe('accounts verified another way', () => {
  it('lets an invited user sign in after setting a password, without a verification step', async () => {
    const email = `verify-invited-${tag}@example.test`;
    createdEmails.push(email);
    await inviteUser(auth, emails, { email, name: 'Invited' });
    const match = /https?:\/\/\S+/.exec(emailsTo(email).at(-1)?.text ?? '');
    const link = new URL(match?.[0] ?? '');
    secrets.push(link.pathname.split('/').pop() ?? '');
    const target = await follow(`${link.pathname}${link.search}`);
    const password = `Pw-${randomUUID()}`;
    secrets.push(password);
    await request(app)
      .post('/api/auth/reset-password')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ token: target.searchParams.get('token'), newPassword: password })
      .expect(200);
    expect((await signIn(email, password)).status).toBe(200);
  });
});

describe('email failures', () => {
  it('still answers 403 and reports the failure', async () => {
    const failing: EmailSender = {
      send: () => Promise.reject(new EmailSendError('Resend rejected the email (HTTP 500)', 500)),
    };
    const other = buildTestApp({ db, emailSender: failing });
    const user = await unverifiedUser('verify-failing');
    const res = await signIn(user.email, user.password, other.app);
    expect(res.status).toBe(403);
    await new Promise((resolve) => setImmediate(resolve));
    expect(other.emailErrors).toEqual([expect.objectContaining({ kind: 'verification' })]);
  });
});

describe('logging', () => {
  it('never writes verification tokens or passwords to the request log', () => {
    const output = logs();
    expect(secrets.length).toBeGreaterThan(5);
    for (const secret of secrets) {
      expect(secret.length).toBeGreaterThan(10);
      expect(output).not.toContain(secret);
    }
    expect(output).toContain('/api/auth/verify-email?token=[REDACTED]');
  });
});
