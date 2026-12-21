import { randomUUID } from 'node:crypto';
import {
  createCredentialUser,
  InvitationAlreadyAcceptedError,
  inviteUser,
  resendInvitation,
} from '@agova/auth';
import { meResponseSchema } from '@agova/validation';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Google sign-in and Connected accounts (ADR-0011 slices 1 and 2) against real PostgreSQL. Only the call to Google's token
// endpoint is faked: Better Auth reads the user from the ID token in that response.
const db = integrationDb();
const GOOGLE = {
  clientId: 'test-client.apps.googleusercontent.com',
  clientSecret: 'test-google-client-secret',
};
const { app, auth, emails, logs } = buildTestApp({ db, google: GOOGLE });
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const tag = randomUUID();
const createdEmails: string[] = [];
const secrets: string[] = [];

interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified?: boolean;
  name?: string;
  /**
   * Google Workspace domain. Test addresses are on example.test, so by default the token says
   * they are Workspace accounts, which AGOVA trusts; `null` leaves the claim out.
   */
  hd?: string | null;
}

/** What the faked Google token endpoint returns next, and how often it was called. */
let identity: GoogleIdentity | null = null;
let tokenStatus = 200;
let tokenCalls = 0;
const realFetch = globalThis.fetch;

beforeEach(() => {
  identity = null;
  tokenStatus = 200;
  tokenCalls = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(TOKEN_ENDPOINT)) return realFetch(input, init);
    tokenCalls += 1;
    if (tokenStatus !== 200 || !identity) {
      return Response.json(
        { error: 'invalid_grant' },
        { status: tokenStatus === 200 ? 400 : tokenStatus },
      );
    }
    const accessToken = `ya29.test-${randomUUID()}`;
    const idToken = unsignedJwt({
      iss: 'https://accounts.google.com',
      aud: GOOGLE.clientId,
      sub: identity.sub,
      email: identity.email,
      email_verified: identity.emailVerified ?? true,
      ...(identity.hd === null ? {} : { hd: identity.hd ?? 'example.test' }),
      name: identity.name ?? 'Google User',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    secrets.push(accessToken, idToken);
    return Response.json({
      access_token: accessToken,
      id_token: idToken,
      expires_in: 3599,
      token_type: 'Bearer',
      scope:
        'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
    });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await db.user.deleteMany({ where: { email: { in: createdEmails } } });
  await db.$disconnect();
});

function unsignedJwt(payload: Record<string, unknown>): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256', typ: 'JWT', kid: 'test' })}.${encode(payload)}.c2lnbmF0dXJl`;
}

function email(prefix: string): string {
  const value = `${prefix}-${tag}@example.test`;
  createdEmails.push(value);
  return value;
}

async function verifiedUser(prefix: string) {
  const address = email(prefix);
  const password = `Pw-${randomUUID()}`;
  secrets.push(password);
  const created = await createCredentialUser(auth, {
    email: address,
    name: prefix,
    password,
    emailVerified: true,
  });
  return { ...created, password };
}

function cookieHeader(setCookie: unknown): string {
  const headers = Array.isArray(setCookie) ? (setCookie as string[]) : [];
  return headers.map((h) => h.split(';')[0]).join('; ');
}

/** Starts Google sign-in like the web app does; returns Google's URL and the browser cookies. */
async function start(appUnderTest = app) {
  const res = await request(appUnderTest)
    .post('/api/auth/sign-in/social')
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({ provider: 'google', callbackURL: '/account', errorCallbackURL: '/sign-in' });
  expect(res.status).toBe(200);
  const url = new URL((res.body as { url: string }).url);
  const state = url.searchParams.get('state') ?? '';
  secrets.push(state);
  return { url, state, cookies: cookieHeader(res.headers['set-cookie']) };
}

/** Returns from Google to the callback like the browser would; resolves the redirect target. */
async function callback(params: Record<string, string>, cookies: string) {
  const query = new URLSearchParams(params).toString();
  const res = await request(app).get(`/api/auth/callback/google?${query}`).set('cookie', cookies);
  expect(res.status).toBe(302);
  return {
    location: new URL(String(res.headers['location']), WEB_ORIGIN),
    cookies: cookieHeader(res.headers['set-cookie']),
  };
}

/** A full sign-in round trip as the given Google identity. */
async function signInWithGoogle(who: GoogleIdentity) {
  identity = who;
  const { state, cookies } = await start();
  const code = `4/test-${randomUUID()}`;
  secrets.push(code);
  return callback({ code, state }, cookies);
}

function me(cookies: string) {
  return request(app).get('/api/v1/me').set('cookie', cookies);
}

/** The signed-in user's sign-in methods, as the account page sees them. */
async function methodsOf(cookies: string) {
  const res = await me(cookies);
  expect(res.status).toBe(200);
  return meResponseSchema.parse(res.body).signInMethods;
}

async function signInWithPassword(address: string, password: string): Promise<string> {
  const res = await request(app)
    .post('/api/auth/sign-in/email')
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({ email: address, password });
  expect(res.status).toBe(200);
  return cookieHeader(res.headers['set-cookie']);
}

/** The reset or invitation link in the latest email to `to`. */
function resetLinkTo(to: string): URL {
  const message = [...emails.sent].reverse().find((m) => m.to === to);
  const match = /https?:\/\/\S+\/api\/auth\/reset-password\/\S+/.exec(message?.text ?? '');
  if (!match) throw new Error(`No reset link in an email to ${to}`);
  const link = new URL(match[0]);
  secrets.push(link.pathname.split('/').pop() ?? '');
  return link;
}

/** Opens a reset or invitation link like a browser; returns where it lands. */
async function openLink(link: URL): Promise<URL> {
  const res = await request(app).get(`${link.pathname}${link.search}`);
  expect(res.status).toBe(302);
  return new URL(String(res.headers['location']), WEB_ORIGIN);
}

/** Starts connecting Google from the account page, like the web app does. */
async function startLink(sessionCookies: string) {
  const res = await request(app)
    .post('/api/auth/link-social')
    .set('origin', WEB_ORIGIN)
    .set('cookie', sessionCookies)
    .set('x-forwarded-for', nextClientIp())
    .send({
      provider: 'google',
      callbackURL: '/account?connected=google',
      errorCallbackURL: '/account',
    });
  expect(res.status).toBe(200);
  const url = new URL((res.body as { url: string }).url);
  const state = url.searchParams.get('state') ?? '';
  secrets.push(state);
  const stateCookies = cookieHeader(res.headers['set-cookie']);
  return { url, state, cookies: [sessionCookies, stateCookies].filter(Boolean).join('; ') };
}

/** A full connect round trip as the given Google identity. */
async function connectGoogle(sessionCookies: string, who: GoogleIdentity) {
  identity = who;
  const { state, cookies } = await startLink(sessionCookies);
  const code = `4/test-${randomUUID()}`;
  secrets.push(code);
  return callback({ code, state }, cookies);
}

function unlink(cookies: string, accountId: string) {
  return request(app)
    .post('/api/auth/unlink-account')
    .set('origin', WEB_ORIGIN)
    .set('cookie', cookies)
    .send({ accountId });
}

describe('starting Google sign-in', () => {
  it('redirects to Google with PKCE, the default scopes, and no offline access', async () => {
    const { url } = await start();
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe(GOOGLE.clientId);
    expect(url.searchParams.get('redirect_uri')).toBe(`${WEB_ORIGIN}/api/auth/callback/google`);
    expect(url.searchParams.get('scope')?.split(' ').sort()).toEqual([
      'email',
      'openid',
      'profile',
    ]);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBeTruthy();
    expect(url.searchParams.get('access_type')).toBeNull();
    expect(url.searchParams.get('prompt')).toBe('select_account');
  });

  // Better Auth checks Origin only on requests that carry cookies (CSRF needs ambient
  // credentials). A cookieless cross-site start cannot read the response (CORS allowlist), and
  // its state is bound to a cookie in the browser that started it.
  it('rejects a cross-site request that carries cookies', async () => {
    const res = await request(app)
      .post('/api/auth/sign-in/social')
      .set('origin', 'https://evil.example')
      .set('cookie', 'better-auth.session_token=anything')
      .set('x-forwarded-for', nextClientIp())
      .send({ provider: 'google', callbackURL: '/account' });
    expect(res.status).toBe(403);
  });

  it('rejects return addresses outside the web origin, even without cookies', async () => {
    for (const body of [
      { callbackURL: 'https://evil.example/account' },
      { callbackURL: '/account', errorCallbackURL: 'https://evil.example/sign-in' },
    ]) {
      const res = await request(app)
        .post('/api/auth/sign-in/social')
        .set('origin', WEB_ORIGIN)
        .set('x-forwarded-for', nextClientIp())
        .send({ provider: 'google', ...body });
      expect(res.status).toBe(403);
    }
  });

  // The web app's sign-in returns an operator to the Kumpas dashboard (ADR-0019).
  it('accepts the dashboard as a return address, with next kept on failure', async () => {
    const res = await request(app)
      .post('/api/auth/sign-in/social')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({
        provider: 'google',
        callbackURL: '/platform',
        errorCallbackURL: '/sign-in?next=%2Fplatform',
      });
    expect(res.status).toBe(200);
    expect(new URL((res.body as { url: string }).url).hostname).toBe('accounts.google.com');
  });
});

describe('Google callback', () => {
  it('links Google to a verified user with the same email and signs them in', async () => {
    const user = await verifiedUser('google-link');
    const result = await signInWithGoogle({ sub: `g-${randomUUID()}`, email: user.email });
    expect(`${result.location.pathname}${result.location.search}`).toBe('/account');
    const res = await me(result.cookies);
    expect(res.status).toBe(200);
    expect((res.body as { user: { email: string } }).user.email).toBe(user.email);

    const account = await db.account.findFirstOrThrow({
      where: { userId: user.id, providerId: 'google' },
    });
    expect(account.idToken).toBeNull();
    expect(account.accessToken).toBeTruthy();
    expect(secrets).not.toContain(account.accessToken);
  });

  it('signs in a user whose Google account is already linked, without changing their name', async () => {
    const user = await verifiedUser('google-again');
    const sub = `g-${randomUUID()}`;
    await signInWithGoogle({ sub, email: user.email, name: 'First Name' });
    const second = await signInWithGoogle({ sub, email: user.email, name: 'Changed At Google' });
    expect(second.location.pathname).toBe('/account');
    expect((await me(second.cookies)).status).toBe(200);
    const accounts = await db.account.findMany({
      where: { userId: user.id, providerId: 'google' },
    });
    expect(accounts).toHaveLength(1);
    // The sign-in update path writes the ID token again; it must still be dropped.
    expect(accounts[0]?.idToken).toBeNull();
    const stored = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.name).toBe('google-again');
  });

  it('refuses an email with no Kumpas account and creates nothing', async () => {
    const address = email('google-unknown');
    const result = await signInWithGoogle({ sub: `g-${randomUUID()}`, email: address });
    expect(result.location.pathname).toBe('/sign-in');
    expect(result.location.searchParams.get('error')).toBe('signup_disabled');
    expect(result.cookies).not.toContain('session_token');
    expect(await db.user.count({ where: { email: address } })).toBe(0);
  });

  it('refuses to link when Google has not verified the email', async () => {
    const user = await verifiedUser('google-unverified-at-google');
    const result = await signInWithGoogle({
      sub: `g-${randomUUID()}`,
      email: user.email,
      emailVerified: false,
    });
    expect(result.location.searchParams.get('error')).toBe('account_not_linked');
    expect(await db.account.count({ where: { userId: user.id, providerId: 'google' } })).toBe(0);
  });

  it('refuses a non-Gmail address outside Google Workspace, even if Google verified it', async () => {
    const user = await verifiedUser('google-consumer-address');
    const result = await signInWithGoogle({
      sub: `g-${randomUUID()}`,
      email: user.email,
      hd: null,
    });
    expect(result.location.searchParams.get('error')).toBe('account_not_linked');
    expect(await db.account.count({ where: { userId: user.id, providerId: 'google' } })).toBe(0);
  });

  it('trusts a Gmail address without a Workspace domain', async () => {
    const address = `google-gmail-${tag}@gmail.com`;
    createdEmails.push(address);
    const invited = await inviteUser(auth, emails, { email: address, name: 'Gmail User' });
    const result = await signInWithGoogle({ sub: `g-${randomUUID()}`, email: address, hd: null });
    expect(result.location.pathname).toBe('/account');
    const stored = await db.user.findUniqueOrThrow({ where: { id: invited.id } });
    expect(stored.emailVerified).toBe(true);
  });

  it('rejects a tampered state without calling Google', async () => {
    identity = { sub: `g-${randomUUID()}`, email: email('google-tampered') };
    const { cookies } = await start();
    const result = await callback({ code: 'x', state: `forged-${randomUUID()}` }, cookies);
    expect(result.location.pathname).toBe('/sign-in');
    expect(result.location.searchParams.get('error')).toBeTruthy();
    expect(tokenCalls).toBe(0);
  });

  it('rejects a state that was already used', async () => {
    const user = await verifiedUser('google-replay');
    identity = { sub: `g-${randomUUID()}`, email: user.email };
    const { state, cookies } = await start();
    const first = await callback({ code: 'first-code-value', state }, cookies);
    expect(first.location.pathname).toBe('/account');
    const replay = await callback({ code: 'second-code-value', state }, cookies);
    expect(replay.location.pathname).toBe('/sign-in');
    expect(replay.location.searchParams.get('error')).toBeTruthy();
    expect(tokenCalls).toBe(1);
  });

  it('reports a failed code exchange', async () => {
    tokenStatus = 400;
    identity = { sub: `g-${randomUUID()}`, email: email('google-bad-code') };
    const { state, cookies } = await start();
    const result = await callback({ code: 'rejected-code-value', state }, cookies);
    expect(result.location.pathname).toBe('/sign-in');
    expect(result.location.searchParams.get('error')).toBe('invalid_code');
  });

  it('returns to sign-in when the user cancels at Google', async () => {
    const { state, cookies } = await start();
    const result = await callback({ error: 'access_denied', state }, cookies);
    expect(result.location.pathname).toBe('/sign-in');
    expect(result.location.searchParams.get('error')).toBe('access_denied');
    expect(tokenCalls).toBe(0);
  });
});

describe('invited users', () => {
  it('mentions Google in the invitation email', async () => {
    const address = email('google-invite-email');
    await inviteUser(auth, emails, { email: address, name: 'Invited' });
    const message = [...emails.sent].reverse().find((m) => m.to === address);
    expect(message?.text).toContain('"Continue with Google"');
    expect(message?.text.split('\n')).toContain(`${WEB_ORIGIN}/sign-in`);
  });

  it('accept with Google: links, verifies the email, keeps the name, and ends the link', async () => {
    const address = email('google-invited');
    const invited = await inviteUser(auth, emails, { email: address, name: 'Invited' });
    const invitation = resetLinkTo(address);

    const result = await signInWithGoogle({
      sub: `g-${randomUUID()}`,
      email: address,
      name: 'Name At Google',
    });
    expect(`${result.location.pathname}${result.location.search}`).toBe('/account');
    expect((await methodsOf(result.cookies)).map((m) => m.provider)).toEqual(['google']);

    const stored = await db.user.findUniqueOrThrow({ where: { id: invited.id } });
    expect(stored.emailVerified).toBe(true);
    expect(stored.name).toBe('Invited');

    // The invitation can no longer set a password, and cannot be resent.
    expect((await openLink(invitation)).searchParams.get('error')).toBe('INVALID_TOKEN');
    expect(await db.verification.count({ where: { value: invited.id } })).toBe(0);
    await expect(resendInvitation(auth, emails, address)).rejects.toThrow(
      InvitationAlreadyAcceptedError,
    );
  });

  it('refuses an invitee whose Google email is not verified, and keeps the invitation', async () => {
    const address = email('google-invited-unverified');
    const invited = await inviteUser(auth, emails, { email: address, name: 'Invited' });
    const invitation = resetLinkTo(address);
    const result = await signInWithGoogle({
      sub: `g-${randomUUID()}`,
      email: address,
      emailVerified: false,
    });
    expect(result.location.searchParams.get('error')).toBe('account_not_linked');
    expect(result.cookies).not.toContain('session_token');
    const stored = await db.user.findUniqueOrThrow({ where: { id: invited.id } });
    expect(stored.emailVerified).toBe(false);
    expect((await openLink(invitation)).searchParams.get('token')).toBeTruthy();
  });

  // Documents the reach of requireLocalEmailVerified: false. Only the operator creates such a
  // user, and only Google-verified ownership of the same email links.
  it('links an unverified user who has a password, and verifies their email', async () => {
    const address = email('google-unverified-with-password');
    const created = await createCredentialUser(auth, {
      email: address,
      name: 'Unverified',
      password: `Pw-${randomUUID()}`,
      emailVerified: false,
    });
    const result = await signInWithGoogle({ sub: `g-${randomUUID()}`, email: address });
    expect(result.location.pathname).toBe('/account');
    const stored = await db.user.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.emailVerified).toBe(true);
  });

  it('ends an outstanding password-reset link when Google is linked', async () => {
    const user = await verifiedUser('google-reset-link');
    const requested = await request(app)
      .post('/api/auth/request-password-reset')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ email: user.email, redirectTo: '/reset-password' });
    expect(requested.status).toBe(200);
    await vi.waitFor(() => resetLinkTo(user.email));
    const resetLink = resetLinkTo(user.email);

    await signInWithGoogle({ sub: `g-${randomUUID()}`, email: user.email });
    expect((await openLink(resetLink)).searchParams.get('error')).toBe('INVALID_TOKEN');
  });

  it('lets a Google-only user add a password through the emailed link', async () => {
    const address = email('google-add-password');
    await inviteUser(auth, emails, { email: address, name: 'Google Only' });
    const { cookies } = await signInWithGoogle({ sub: `g-${randomUUID()}`, email: address });

    const requested = await request(app)
      .post('/api/auth/request-password-reset')
      .set('origin', WEB_ORIGIN)
      .set('cookie', cookies)
      .set('x-forwarded-for', nextClientIp())
      .send({ email: address, redirectTo: '/reset-password' });
    expect(requested.status).toBe(200);
    await vi.waitFor(() => resetLinkTo(address));
    const target = await openLink(resetLinkTo(address));
    const password = `Pw-${randomUUID()}`;
    secrets.push(password);
    const reset = await request(app)
      .post('/api/auth/reset-password')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ token: target.searchParams.get('token'), newPassword: password });
    expect(reset.status).toBe(200);

    const fresh = await signInWithPassword(address, password);
    expect((await methodsOf(fresh)).map((m) => m.provider)).toEqual(['google', 'password']);
  });
});

describe('Connected accounts', () => {
  it('connects Google with the same email, without keeping the ID token', async () => {
    const user = await verifiedUser('google-connect');
    const session = await signInWithPassword(user.email, user.password);
    expect((await methodsOf(session)).map((m) => m.provider)).toEqual(['password']);

    const result = await connectGoogle(session, { sub: `g-${randomUUID()}`, email: user.email });
    expect(`${result.location.pathname}${result.location.search}`).toBe(
      '/account?connected=google',
    );
    expect((await methodsOf(session)).map((m) => m.provider)).toEqual(['google', 'password']);
    const account = await db.account.findFirstOrThrow({
      where: { userId: user.id, providerId: 'google' },
    });
    expect(account.idToken).toBeNull();
    expect(secrets).not.toContain(account.accessToken);
  });

  it('ends an outstanding password-reset link when Google is connected', async () => {
    const user = await verifiedUser('google-connect-reset-link');
    const session = await signInWithPassword(user.email, user.password);
    const requested = await request(app)
      .post('/api/auth/request-password-reset')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ email: user.email, redirectTo: '/reset-password' });
    expect(requested.status).toBe(200);
    await vi.waitFor(() => resetLinkTo(user.email));
    const resetLink = resetLinkTo(user.email);

    await connectGoogle(session, { sub: `g-${randomUUID()}`, email: user.email });
    expect((await openLink(resetLink)).searchParams.get('error')).toBe('INVALID_TOKEN');
  });

  it('refuses a Google account with a different email', async () => {
    const user = await verifiedUser('google-connect-other-email');
    const session = await signInWithPassword(user.email, user.password);
    const result = await connectGoogle(session, {
      sub: `g-${randomUUID()}`,
      email: email('someone-else'),
    });
    expect(result.location.pathname).toBe('/account');
    expect(result.location.searchParams.get('error')).toBe('email_does_not_match');
    expect(await db.account.count({ where: { userId: user.id, providerId: 'google' } })).toBe(0);
  });

  it('refuses a Google account already connected to another user', async () => {
    const owner = await verifiedUser('google-connect-owner');
    const sub = `g-${randomUUID()}`;
    await signInWithGoogle({ sub, email: owner.email });

    const other = await verifiedUser('google-connect-taker');
    const session = await signInWithPassword(other.email, other.password);
    const result = await connectGoogle(session, { sub, email: other.email });
    expect(result.location.searchParams.get('error')).toBe(
      'account_already_linked_to_different_user',
    );
    expect(await db.account.count({ where: { userId: other.id, providerId: 'google' } })).toBe(0);
  });

  it('refuses a Google email that Google has not verified', async () => {
    const user = await verifiedUser('google-connect-unverified');
    const session = await signInWithPassword(user.email, user.password);
    const result = await connectGoogle(session, {
      sub: `g-${randomUUID()}`,
      email: user.email,
      emailVerified: false,
    });
    expect(result.location.searchParams.get('error')).toBe('unable_to_link_account');
    expect(await db.account.count({ where: { userId: user.id, providerId: 'google' } })).toBe(0);
  });

  it('refuses to connect a non-Gmail address outside Google Workspace', async () => {
    const user = await verifiedUser('google-connect-consumer');
    const session = await signInWithPassword(user.email, user.password);
    const result = await connectGoogle(session, {
      sub: `g-${randomUUID()}`,
      email: user.email,
      hd: null,
    });
    expect(result.location.searchParams.get('error')).toBe('unable_to_link_account');
    expect(await db.account.count({ where: { userId: user.id, providerId: 'google' } })).toBe(0);
  });

  it('requires a session, a same-site request, and the redirect flow', async () => {
    const anonymous = await request(app)
      .post('/api/auth/link-social')
      .set('origin', WEB_ORIGIN)
      .send({ provider: 'google', callbackURL: '/account' });
    expect(anonymous.status).toBe(401);

    const user = await verifiedUser('google-connect-guards');
    const session = await signInWithPassword(user.email, user.password);
    const crossSite = await request(app)
      .post('/api/auth/link-social')
      .set('origin', 'https://evil.example')
      .set('cookie', session)
      .send({ provider: 'google', callbackURL: '/account' });
    expect(crossSite.status).toBe(403);

    const token = unsignedJwt({
      sub: `g-${randomUUID()}`,
      email: user.email,
      aud: GOOGLE.clientId,
    });
    const idToken = await request(app)
      .post('/api/auth/link-social')
      .set('origin', WEB_ORIGIN)
      .set('cookie', session)
      .send({ provider: 'google', idToken: { token } });
    expect(idToken.status).toBe(404);
    expect((idToken.body as { code?: string }).code).toBe('ID_TOKEN_NOT_SUPPORTED');
    expect(await db.account.count({ where: { userId: user.id, providerId: 'google' } })).toBe(0);
  });

  it('disconnects Google when a password remains', async () => {
    const user = await verifiedUser('google-disconnect');
    const session = await signInWithPassword(user.email, user.password);
    await connectGoogle(session, { sub: `g-${randomUUID()}`, email: user.email });
    const google = (await methodsOf(session)).find((m) => m.provider === 'google');
    expect(google).toBeDefined();
    const sub = (await db.account.findFirstOrThrow({ where: { id: google?.id } })).accountId;

    const viaGoogle = await signInWithGoogle({ sub, email: user.email });
    expect((await me(viaGoogle.cookies)).status).toBe(200);

    const res = await unlink(session, google?.id ?? '');
    expect(res.status).toBe(200);
    expect((await methodsOf(session)).map((m) => m.provider)).toEqual(['password']);
    // Other sessions, such as one started through Google, end; this one stays.
    expect((await me(viaGoogle.cookies)).status).toBe(401);
  });

  it('refuses to remove the last sign-in method', async () => {
    const address = email('google-only-unlink');
    await inviteUser(auth, emails, { email: address, name: 'Only Google' });
    const { cookies } = await signInWithGoogle({ sub: `g-${randomUUID()}`, email: address });
    const [only] = await methodsOf(cookies);

    const res = await unlink(cookies, only?.id ?? '');
    expect(res.status).toBe(400);
    expect((res.body as { code?: string }).code).toBe('FAILED_TO_UNLINK_LAST_ACCOUNT');
    expect((await methodsOf(cookies)).map((m) => m.provider)).toEqual(['google']);
  });

  it('refuses to disconnect with a session older than 24 hours', async () => {
    const user = await verifiedUser('google-disconnect-stale');
    const session = await signInWithPassword(user.email, user.password);
    await connectGoogle(session, { sub: `g-${randomUUID()}`, email: user.email });
    const google = (await methodsOf(session)).find((m) => m.provider === 'google');
    await db.session.updateMany({
      where: { userId: user.id },
      data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });

    const res = await unlink(session, google?.id ?? '');
    expect(res.status).toBe(403);
    expect((res.body as { code?: string }).code).toBe('SESSION_NOT_FRESH');
    expect(await db.account.count({ where: { userId: user.id, providerId: 'google' } })).toBe(1);
  });

  it("cannot disconnect another user's Google account", async () => {
    const victim = await verifiedUser('google-unlink-victim');
    const victimSession = await signInWithPassword(victim.email, victim.password);
    await connectGoogle(victimSession, { sub: `g-${randomUUID()}`, email: victim.email });
    const victimGoogle = (await methodsOf(victimSession)).find((m) => m.provider === 'google');

    const attacker = await verifiedUser('google-unlink-attacker');
    const session = await signInWithPassword(attacker.email, attacker.password);
    await connectGoogle(session, { sub: `g-${randomUUID()}`, email: attacker.email });

    const res = await unlink(session, victimGoogle?.id ?? '');
    expect(res.status).toBe(400);
    expect((res.body as { code?: string }).code).toBe('ACCOUNT_NOT_FOUND');
    expect(await db.account.count({ where: { userId: victim.id, providerId: 'google' } })).toBe(1);
  });
});

describe('closed routes', () => {
  it('refuses ID-token sign-in, which would skip state and PKCE', async () => {
    const user = await verifiedUser('google-id-token');
    const token = unsignedJwt({
      sub: `g-${randomUUID()}`,
      email: user.email,
      aud: GOOGLE.clientId,
    });
    const res = await request(app)
      .post('/api/auth/sign-in/social')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ provider: 'google', idToken: { token } });
    expect(res.status).toBe(404);
    expect((res.body as { code?: string }).code).toBe('ID_TOKEN_NOT_SUPPORTED');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('does not hand Google tokens to a signed-in browser', async () => {
    const user = await verifiedUser('google-token-routes');
    const { cookies } = await signInWithGoogle({ sub: `g-${randomUUID()}`, email: user.email });
    expect((await me(cookies)).status).toBe(200);
    for (const path of ['/api/auth/get-access-token', '/api/auth/refresh-token']) {
      const res = await request(app)
        .post(path)
        .set('origin', WEB_ORIGIN)
        .set('cookie', cookies)
        .send({ providerId: 'google' });
      expect(res.status).toBe(404);
    }
    const info = await request(app).get('/api/auth/account-info').set('cookie', cookies);
    expect(info.status).toBe(404);
  });
});

describe('without a Google client', () => {
  it('reports Google as disabled and refuses to start it', async () => {
    const other = buildTestApp({ db });
    const providers = await request(other.app).get('/api/v1/auth/providers');
    expect(providers.status).toBe(200);
    expect(providers.body).toEqual({ google: false });

    const res = await request(other.app)
      .post('/api/auth/sign-in/social')
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({ provider: 'google', callbackURL: '/account' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.body)).not.toContain('accounts.google.com');
  });

  it('reports Google as enabled when configured', async () => {
    expect((await request(app).get('/api/v1/auth/providers')).body).toEqual({ google: true });
  });
});

describe('logging', () => {
  it('never writes codes, states, or tokens to the request log', () => {
    const output = logs();
    expect(secrets.length).toBeGreaterThan(10);
    for (const secret of secrets) {
      expect(secret.length).toBeGreaterThan(10);
      expect(output).not.toContain(secret);
    }
    expect(output).toContain('/api/auth/callback/google?code=[REDACTED]');
    expect(output).not.toContain(GOOGLE.clientSecret);
  });
});
