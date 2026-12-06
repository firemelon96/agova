import { randomUUID } from 'node:crypto';
import { createCredentialUser, inviteUser } from '@agova/auth';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Google sign-in (ADR-0011 slice 1) against real PostgreSQL. Only the call to Google's token
// endpoint is faked: Better Auth reads the user from the ID token in that response.
const db = integrationDb();
const GOOGLE = {
  clientId: 'test-client.apps.googleusercontent.com',
  clientSecret: 'test-google-client-secret',
};
const { app, auth, logs } = buildTestApp({ db, google: GOOGLE });
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const tag = randomUUID();
const createdEmails: string[] = [];
const secrets: string[] = [];

interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified?: boolean;
  name?: string;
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
  return createCredentialUser(auth, {
    email: address,
    name: prefix,
    password,
    emailVerified: true,
  });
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

  it('refuses an email with no AGOVA account and creates nothing', async () => {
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

  it('refuses to link to an AGOVA user whose email is not verified yet', async () => {
    const address = email('google-invited');
    const invited = await inviteUser(
      auth,
      { send: () => Promise.resolve({ id: 'x' }) },
      {
        email: address,
        name: 'Invited',
      },
    );
    const result = await signInWithGoogle({ sub: `g-${randomUUID()}`, email: address });
    expect(result.location.searchParams.get('error')).toBe('account_not_linked');
    expect(await db.account.count({ where: { userId: invited.id, providerId: 'google' } })).toBe(0);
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
