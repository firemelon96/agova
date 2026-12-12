import { describe, expect, it } from 'vitest';
import {
  confirmsOrganizationName,
  getMembers,
  getOrganization,
  getOrganizations,
  roleLabel,
} from '../src/lib/organizations';

const BASE = 'http://api.test';
const COOKIE = 'better-auth.session_token=abc.def';
const ORG_ID = '019a0000-0000-7000-8000-000000000001';

function respondWith(expectedUrl: string, status: number, body: unknown): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(expectedUrl);
    expect(new Headers(init?.headers).get('cookie')).toBe(COOKIE);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

const neverCalled: typeof fetch = () => Promise.reject(new Error('should not be called'));

describe('getOrganizations', () => {
  const url = `${BASE}/api/v1/organizations`;

  it('is signed-out without calling the API when there is no cookie', async () => {
    expect(await getOrganizations(BASE, null, neverCalled)).toEqual({ state: 'signed-out' });
  });

  it('returns the organizations the API lists', async () => {
    const organizations = [{ id: ORG_ID, name: 'Island Tours', role: 'OWNER' }];
    expect(await getOrganizations(BASE, COOKIE, respondWith(url, 200, { organizations }))).toEqual({
      state: 'ok',
      organizations,
    });
  });

  it.each([
    [401, {}, 'signed-out'],
    [500, {}, 'unavailable'],
    [200, { organizations: [{ id: ORG_ID, name: 'X', role: 'VIEWER' }] }, 'unavailable'],
  ])('maps status %i to %s', async (status, body, state) => {
    expect(await getOrganizations(BASE, COOKIE, respondWith(url, status, body))).toEqual({
      state,
    });
  });

  it('is unavailable when the API cannot be reached', async () => {
    const failing: typeof fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    expect(await getOrganizations(BASE, COOKIE, failing)).toEqual({ state: 'unavailable' });
  });
});

describe('getOrganization', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}`;

  it('returns the organization and role', async () => {
    const body = {
      organization: {
        id: ORG_ID,
        name: 'Island Tours',
        timezone: 'Asia/Manila',
        currency: 'PHP',
        slug: 'island-tours',
        plan: 'BOOKING_PAGE',
      },
      role: 'STAFF',
      membershipId: '019a0000-0000-7000-8000-000000000002',
      permissions: ['organization:view'],
    };
    expect(await getOrganization(BASE, COOKIE, ORG_ID, respondWith(url, 200, body))).toEqual({
      state: 'ok',
      ...body,
    });
  });

  it('is not-found when the API answers 404', async () => {
    expect(await getOrganization(BASE, COOKIE, ORG_ID, respondWith(url, 404, {}))).toEqual({
      state: 'not-found',
    });
  });

  it('encodes the id so it cannot change the API path', async () => {
    const sneaky = '../me';
    const fetchSpy = respondWith(`${BASE}/api/v1/organizations/..%2Fme`, 404, {});
    expect(await getOrganization(BASE, COOKIE, sneaky, fetchSpy)).toEqual({ state: 'not-found' });
  });

  it('is signed-out without a cookie', async () => {
    expect(await getOrganization(BASE, null, ORG_ID, neverCalled)).toEqual({
      state: 'signed-out',
    });
  });
});

describe('roleLabel', () => {
  it('names each role', () => {
    expect([roleLabel('OWNER'), roleLabel('ADMIN'), roleLabel('STAFF')]).toEqual([
      'Owner',
      'Admin',
      'Staff',
    ]);
  });
});

describe('getMembers', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/members`;
  const member = {
    membershipId: '019a0000-0000-7000-8000-000000000003',
    userId: 'u1',
    name: 'Ana',
    email: 'ana@example.test',
    role: 'STAFF',
    status: 'invited',
    joinedAt: '2026-12-06T08:00:00.000Z',
    isYou: false,
    canChangeRole: true,
    canRemove: true,
    canResendInvitation: true,
    canTransferOwnership: false,
  };

  it('returns the members', async () => {
    const result = await getMembers(
      BASE,
      COOKIE,
      ORG_ID,
      respondWith(url, 200, { members: [member] }),
    );
    expect(result).toEqual({ state: 'ok', members: [member] });
  });

  it.each([
    [401, 'signed-out'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [500, 'unavailable'],
  ])('maps status %i to %s', async (status, state) => {
    expect(await getMembers(BASE, COOKIE, ORG_ID, respondWith(url, status, {}))).toEqual({ state });
  });
});

describe('confirmsOrganizationName', () => {
  it('accepts the exact name, ignoring spaces around it', () => {
    expect(confirmsOrganizationName('Island Tours', 'Island Tours')).toBe(true);
    expect(confirmsOrganizationName('  Island Tours ', 'Island Tours')).toBe(true);
  });

  it('refuses anything else, including a different case or an empty value', () => {
    expect(confirmsOrganizationName('island tours', 'Island Tours')).toBe(false);
    expect(confirmsOrganizationName('Island', 'Island Tours')).toBe(false);
    expect(confirmsOrganizationName('', 'Island Tours')).toBe(false);
  });
});
