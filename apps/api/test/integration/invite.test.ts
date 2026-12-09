import { randomUUID } from 'node:crypto';
import {
  createCredentialUser,
  INVITATION_TTL_SECONDS,
  InvitationAlreadyAcceptedError,
  inviteUser,
  resendInvitation,
  RESET_PASSWORD_TOKEN_TTL_SECONDS,
  UserAlreadyExistsError,
  UserNotFoundError,
} from '@agova/auth';
import { EmailSendError, type EmailSender } from '@agova/notifications';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Email invitations (ADR-0010 slice 3) against real PostgreSQL.
const db = integrationDb();
const { app, auth, emails, logs } = buildTestApp({ db });
const tag = randomUUID();
const createdEmails: string[] = [];
const secrets: string[] = [];

afterAll(async () => {
  await db.user.deleteMany({ where: { email: { in: createdEmails } } });
  await db.$disconnect();
});

function newEmail(prefix: string): string {
  const email = `${prefix}-${tag}@example.test`;
  createdEmails.push(email);
  return email;
}

function newPassword(): string {
  const value = `Pw-${randomUUID()}`;
  secrets.push(value);
  return value;
}

/** The link in the most recent captured email to `to`. */
function lastLinkTo(to: string): URL {
  const message = [...emails.sent].reverse().find((m) => m.to === to);
  const match = /https?:\/\/\S+/.exec(message?.text ?? '');
  if (!match) throw new Error(`No link in an email to ${to}`);
  const link = new URL(match[0]);
  secrets.push(link.pathname.split('/').pop() ?? '');
  return link;
}

/** Follows the link like a browser; returns the redirect target. */
async function follow(link: URL) {
  const res = await request(app).get(`${link.pathname}${link.search}`);
  expect(res.status).toBe(302);
  return new URL(String(res.headers['location']), WEB_ORIGIN);
}

async function setPassword(link: URL, password: string) {
  const target = await follow(link);
  const token = target.searchParams.get('token') ?? '';
  return request(app)
    .post('/api/auth/reset-password')
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({ token, newPassword: password });
}

function signIn(email: string, password: string) {
  return request(app)
    .post('/api/auth/sign-in/email')
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({ email, password });
}

describe('inviteUser', () => {
  it('creates the user without a password and emails one invitation link', async () => {
    const email = newEmail('invite-new');
    const before = emails.sent.length;
    const invited = await inviteUser(auth, emails, { email, name: 'New Invitee' });

    expect(emails.sent.length).toBe(before + 1);
    expect(emails.sent.at(-1)).toMatchObject({ to: email, subject: "You're invited to Kumpas" });
    expect(await db.account.count({ where: { userId: invited.id } })).toBe(0);
    const user = await db.user.findUniqueOrThrow({ where: { id: invited.id } });
    expect(user.emailVerified).toBe(false);

    const link = lastLinkTo(email);
    expect(link.origin).toBe(WEB_ORIGIN);
    expect(link.pathname.startsWith('/api/auth/reset-password/')).toBe(true);
  });

  it('lets the invitee set a password, sign in, and marks the email verified', async () => {
    const email = newEmail('invite-accept');
    const invited = await inviteUser(auth, emails, { email, name: 'Accepting' });
    const password = newPassword();

    expect((await signIn(email, password)).status).toBe(401);

    const target = await follow(lastLinkTo(email));
    expect(target.pathname).toBe('/reset-password');
    expect(target.searchParams.get('invite')).toBe('1');
    expect(target.searchParams.get('token')).toBeTruthy();

    expect((await setPassword(lastLinkTo(email), password)).status).toBe(200);
    expect((await signIn(email, password)).status).toBe(200);
    const user = await db.user.findUniqueOrThrow({ where: { id: invited.id } });
    expect(user.emailVerified).toBe(true);
  });

  it('gives invitation links 72 hours, while reset links keep 1 hour', async () => {
    const email = newEmail('invite-ttl');
    const invited = await inviteUser(auth, emails, { email, name: 'TTL' });
    const row = await db.verification.findFirstOrThrow({ where: { value: invited.id } });
    const hours = (row.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(INVITATION_TTL_SECONDS / 3600 - 0.02);
    expect(hours).toBeLessThanOrEqual(INVITATION_TTL_SECONDS / 3600);
    expect(RESET_PASSWORD_TOKEN_TTL_SECONDS).toBe(3600);
  });

  it('rejects an existing email and sends nothing', async () => {
    const email = newEmail('invite-dup');
    await inviteUser(auth, emails, { email, name: 'First' });
    const before = emails.sent.length;
    await expect(inviteUser(auth, emails, { email, name: 'Second' })).rejects.toThrow(
      UserAlreadyExistsError,
    );
    expect(emails.sent.length).toBe(before);
    expect(await db.user.count({ where: { email } })).toBe(1);
  });

  it('reports a failed email to the caller and keeps the account for a resend', async () => {
    const failing: EmailSender = {
      send: () => Promise.reject(new EmailSendError('Resend rejected the email (HTTP 500)', 500)),
    };
    const email = newEmail('invite-fail');
    await expect(inviteUser(auth, failing, { email, name: 'Fail' })).rejects.toThrow(
      EmailSendError,
    );
    expect(await db.user.count({ where: { email } })).toBe(1);
    await resendInvitation(auth, emails, email);
    expect(lastLinkTo(email)).toBeInstanceOf(URL);
  });
});

describe('resendInvitation', () => {
  it('sends a new link and invalidates the old one', async () => {
    const email = newEmail('invite-resend');
    await inviteUser(auth, emails, { email, name: 'Resend' });
    const oldLink = lastLinkTo(email);
    await resendInvitation(auth, emails, email);
    const newLink = lastLinkTo(email);
    expect(newLink.href).not.toBe(oldLink.href);

    const oldTarget = await follow(oldLink);
    expect(oldTarget.searchParams.get('error')).toBe('INVALID_TOKEN');
    expect((await setPassword(newLink, newPassword())).status).toBe(200);
  });

  it('refuses a user who already has a password', async () => {
    const email = newEmail('invite-has-password');
    await createCredentialUser(auth, { email, name: 'Has Password', password: newPassword() });
    await expect(resendInvitation(auth, emails, email)).rejects.toThrow(
      InvitationAlreadyAcceptedError,
    );
  });

  it('refuses an unknown email', async () => {
    await expect(resendInvitation(auth, emails, `nobody-${tag}@example.test`)).rejects.toThrow(
      UserNotFoundError,
    );
  });
});

describe('ordinary password reset', () => {
  it('also marks the email verified', async () => {
    const email = newEmail('reset-verifies');
    const user = await createCredentialUser(auth, {
      email,
      name: 'Reset',
      password: newPassword(),
    });
    await request(app)
      .post('/api/auth/request-password-reset')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ email, redirectTo: '/reset-password' })
      .expect(200);
    expect((await setPassword(lastLinkTo(email), newPassword())).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified).toBe(true);
  });
});

describe('logging', () => {
  it('never writes invitation tokens or passwords to the request log', () => {
    const output = logs();
    expect(secrets.length).toBeGreaterThan(5);
    for (const secret of secrets) {
      expect(secret.length).toBeGreaterThan(10);
      expect(output).not.toContain(secret);
    }
  });
});
