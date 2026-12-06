import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { EmailSendError, type EmailSender } from '@agova/notifications';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Password reset and change (ADR-0010 slice 2) against real PostgreSQL.
const db = integrationDb();
const { app, auth, emails, logs } = buildTestApp({ db });
const tag = randomUUID();
const createdEmails: string[] = [];
const secrets: string[] = [];

afterAll(async () => {
  await db.user.deleteMany({ where: { email: { in: createdEmails } } });
  await db.$disconnect();
});

function newPassword(): string {
  const value = `Pw-${randomUUID()}`;
  secrets.push(value);
  return value;
}

async function newUser(prefix: string) {
  const email = `${prefix}-${tag}@example.test`;
  createdEmails.push(email);
  const password = newPassword();
  await createCredentialUser(auth, { email, name: prefix, password, emailVerified: true });
  return { email, password };
}

function sessionCookieFrom(setCookie: unknown): string {
  const headers = Array.isArray(setCookie) ? (setCookie as string[]) : [];
  const header = headers.find((h) => h.startsWith('better-auth.session_token='));
  if (!header) throw new Error('No session cookie in response');
  return header.split(';')[0] ?? '';
}

async function signIn(email: string, password: string) {
  return request(app)
    .post('/api/auth/sign-in/email')
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({ email, password });
}

async function signedInCookie(email: string, password: string): Promise<string> {
  const res = await signIn(email, password);
  expect(res.status).toBe(200);
  return sessionCookieFrom(res.headers['set-cookie']);
}

function requestReset(email: string, ip = nextClientIp()) {
  return request(app)
    .post('/api/auth/request-password-reset')
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', ip)
    .send({ email, redirectTo: '/reset-password' });
}

/** Requests a reset for `email` and returns the link from the captured email. */
async function resetLinkFor(email: string): Promise<URL> {
  const before = emails.sent.length;
  expect((await requestReset(email)).status).toBe(200);
  const sent = emails.sent.slice(before);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.to).toBe(email);
  const match = /https?:\/\/\S+/.exec(sent[0]?.text ?? '');
  if (!match) throw new Error('No link in the reset email');
  const link = new URL(match[0]);
  secrets.push(link.pathname.split('/').pop() ?? '');
  return link;
}

/** Follows the emailed link the way the browser would and returns the token from the redirect. */
async function tokenFromLink(link: URL): Promise<string> {
  const res = await request(app).get(`${link.pathname}${link.search}`);
  expect(res.status).toBe(302);
  const location = new URL(String(res.headers['location']), WEB_ORIGIN);
  expect(location.origin).toBe(WEB_ORIGIN);
  expect(location.pathname).toBe('/reset-password');
  const token = location.searchParams.get('token');
  if (!token) throw new Error('No token in the redirect');
  return token;
}

function resetPassword(token: string, password: string) {
  return request(app)
    .post('/api/auth/reset-password')
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({ token, newPassword: password });
}

describe('password reset', () => {
  it('emails a link to the web origin for a known account', async () => {
    const { email } = await newUser('reset-link');
    const link = await resetLinkFor(email);
    expect(link.origin).toBe(WEB_ORIGIN);
    expect(link.pathname.startsWith('/api/auth/reset-password/')).toBe(true);
    expect(link.searchParams.get('callbackURL')).toBe('/reset-password');
  });

  it('answers an unknown email the same way and sends nothing', async () => {
    const { email } = await newUser('reset-known');
    const known = await requestReset(email);
    const before = emails.sent.length;
    const unknown = await requestReset(`nobody-${tag}@example.test`);
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    expect(emails.sent.length).toBe(before);
  });

  it('sets the new password, ends every session, and works only once', async () => {
    const { email, password } = await newUser('reset-flow');
    const cookie = await signedInCookie(email, password);
    const token = await tokenFromLink(await resetLinkFor(email));
    const replacement = newPassword();

    expect((await resetPassword(token, replacement)).status).toBe(200);

    expect((await request(app).get('/api/v1/me').set('cookie', cookie)).status).toBe(401);
    expect((await signIn(email, password)).status).toBe(401);
    expect((await signIn(email, replacement)).status).toBe(200);
    expect((await resetPassword(token, newPassword())).status).toBe(400);
  });

  it('rejects an expired token', async () => {
    const { email } = await newUser('reset-expired');
    const token = await tokenFromLink(await resetLinkFor(email));
    await db.verification.updateMany({
      where: { identifier: `reset-password:${token}` },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await resetPassword(token, newPassword())).status).toBe(400);
  });

  it('rejects a password shorter than 8 characters', async () => {
    const { email } = await newUser('reset-short');
    const token = await tokenFromLink(await resetLinkFor(email));
    expect((await resetPassword(token, 'short')).status).toBe(400);
  });

  it('limits reset requests to 3 per minute per client', async () => {
    const ip = nextClientIp();
    const email = `nobody-limit-${tag}@example.test`;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await requestReset(email, ip)).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('still answers when the email fails to send, and reports the failure', async () => {
    const failing: EmailSender = {
      send: () => Promise.reject(new EmailSendError('Resend rejected the email (HTTP 500)', 500)),
    };
    const other = buildTestApp({ db, emailSender: failing });
    const { email } = await newUser('reset-failing');
    const res = await request(other.app)
      .post('/api/auth/request-password-reset')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ email, redirectTo: '/reset-password' });
    expect(res.status).toBe(200);
    await new Promise((resolve) => setImmediate(resolve));
    expect(other.emailErrors).toHaveLength(1);
    expect(other.emailErrors[0]?.kind).toBe('password-reset');
  });
});

describe('change password', () => {
  function changePassword(cookie: string, body: object, origin = WEB_ORIGIN) {
    return request(app)
      .post('/api/auth/change-password')
      .set('origin', origin)
      .set('x-forwarded-for', nextClientIp())
      .set('cookie', cookie)
      .send(body);
  }

  it('rejects a wrong current password', async () => {
    const { email, password } = await newUser('change-wrong');
    const cookie = await signedInCookie(email, password);
    const res = await changePassword(cookie, {
      currentPassword: `wrong-${randomUUID()}`,
      newPassword: newPassword(),
      revokeOtherSessions: true,
    });
    expect(res.status).toBe(400);
  });

  it('changes the password, issues a new cookie, and signs out other sessions', async () => {
    const { email, password } = await newUser('change-ok');
    const current = await signedInCookie(email, password);
    const other = await signedInCookie(email, password);
    const replacement = newPassword();

    const res = await changePassword(current, {
      currentPassword: password,
      newPassword: replacement,
      revokeOtherSessions: true,
    });
    expect(res.status).toBe(200);
    const renewed = sessionCookieFrom(res.headers['set-cookie']);

    expect((await request(app).get('/api/v1/me').set('cookie', renewed)).status).toBe(200);
    expect((await request(app).get('/api/v1/me').set('cookie', other)).status).toBe(401);
    expect((await signIn(email, password)).status).toBe(401);
    expect((await signIn(email, replacement)).status).toBe(200);
  });

  it('rejects a cross-site request (CSRF)', async () => {
    const { email, password } = await newUser('change-csrf');
    const cookie = await signedInCookie(email, password);
    const res = await changePassword(
      cookie,
      { currentPassword: password, newPassword: newPassword(), revokeOtherSessions: true },
      'https://evil.example',
    );
    expect(res.status).toBe(403);
  });
});

describe('logging', () => {
  it('never writes reset tokens or passwords to the request log', () => {
    const output = logs();
    expect(secrets.length).toBeGreaterThan(5);
    for (const secret of secrets) {
      expect(secret.length).toBeGreaterThan(10);
      expect(output).not.toContain(secret);
    }
    expect(output).toContain('/api/auth/reset-password/[REDACTED]');
  });
});
