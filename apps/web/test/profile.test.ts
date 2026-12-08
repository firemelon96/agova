import { EMPTY_ORGANIZATION_PROFILE } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import { getOrganizationProfile } from '../src/lib/profile';

const BASE = 'http://api.test';
const COOKIE = 'better-auth.session_token=abc.def';
const ORG_ID = '019a0000-0000-7000-8000-000000000001';
const url = `${BASE}/api/v1/organizations/${ORG_ID}/profile`;

function respondWith(status: number, body: unknown): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(url);
    expect(new Headers(init?.headers).get('cookie')).toBe(COOKIE);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

describe('getOrganizationProfile', () => {
  const answer = {
    name: 'Island Tours',
    profile: { ...EMPTY_ORGANIZATION_PROFILE, slogan: 'Since 2010' },
  };

  it('returns the name and settings', async () => {
    expect(await getOrganizationProfile(BASE, COOKIE, ORG_ID, respondWith(200, answer))).toEqual({
      state: 'ok',
      ...answer,
    });
  });

  it('maps the API refusals and odd answers', async () => {
    expect(await getOrganizationProfile(BASE, null, ORG_ID)).toEqual({ state: 'signed-out' });
    expect(await getOrganizationProfile(BASE, COOKIE, ORG_ID, respondWith(401, {}))).toEqual({
      state: 'signed-out',
    });
    expect(await getOrganizationProfile(BASE, COOKIE, ORG_ID, respondWith(404, {}))).toEqual({
      state: 'not-found',
    });
    expect(
      await getOrganizationProfile(BASE, COOKIE, ORG_ID, respondWith(200, { name: 'x' })),
    ).toEqual({ state: 'unavailable' });
    const down: typeof fetch = () => Promise.reject(new Error('down'));
    expect(await getOrganizationProfile(BASE, COOKIE, ORG_ID, down)).toEqual({
      state: 'unavailable',
    });
  });
});
