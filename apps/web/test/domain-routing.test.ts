import { getRedirectUrl, getRewrittenUrl, isRewrite } from 'next/experimental/testing/server';
import { NextRequest, type NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDomainCache,
  DOMAIN_CACHE_MAX,
  DOMAIN_CACHE_MS,
  DOMAIN_STALE_MS,
  findBusinessDomain,
  isKumpasHost,
  requestAddress,
} from '../src/lib/domain-routing';
import { proxy } from '../src/proxy';

// Businesses' own domains (ADR-0017 decision 8): what each address shows.

const KUMPAS = 'https://kumpas.example';
const API = 'http://api.internal:4000';
const SHOP = { slug: 'el-nido-tours', mainHost: 'elnido.example', onPlan: true };
const api = vi.fn<typeof fetch>();
let answer: { status: number; body: unknown };

beforeEach(() => {
  clearDomainCache();
  answer = { status: 200, body: SHOP };
  api.mockReset();
  api.mockImplementation(() =>
    Promise.resolve(Response.json(answer.body, { status: answer.status })),
  );
  vi.stubGlobal('fetch', api);
  vi.stubEnv('API_INTERNAL_URL', API);
  vi.stubEnv('PUBLIC_ORIGIN', KUMPAS);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const visit = (path: string, host = SHOP.mainHost, headers: Record<string, string> = {}) =>
  proxy(
    new NextRequest(`https://${host}${path}`, {
      headers: { host, 'x-forwarded-proto': 'https', 'x-forwarded-for': '10.1.2.3', ...headers },
    }),
  );
const drawn = (response: NextResponse) => new URL(getRewrittenUrl(response) ?? 'none:').pathname;
const marker = (response: Response) =>
  response.headers.get('x-middleware-request-x-kumpas-own-domain');

describe('a business’s own domain', () => {
  it('shows the business’s pages at clean addresses', async () => {
    for (const [path, page] of [
      ['/', '/b/el-nido-tours'],
      ['/services/x?date=2027-01-05', '/b/el-nido-tours/services/x'],
      ['/book', '/b/el-nido-tours/book'],
      ['/find', '/b/el-nido-tours/find'],
      ['/bookings/ABCD2345?t=tok', '/b/el-nido-tours/bookings/ABCD2345'],
    ] as const) {
      const response = await visit(path);
      expect(drawn(response), path).toBe(page);
      expect(marker(response), path).toBe('1');
    }
    expect(getRewrittenUrl(await visit('/book?date=2027-01-05'))).toContain('?date=2027-01-05');
  });

  it('never reaches a page outside the business’s own', async () => {
    for (const path of [
      '/sign-in',
      '/start',
      '/account',
      '/o/01a28846-46ce-75d2-ac01-3366bb358c05',
      '/embed/b/el-nido-tours/services/x',
      '/b/other-tours',
      '/b/el-nido-tours-2',
      '/../sign-in',
      '/%2e%2e/%2e%2e/sign-in',
      '/pricing',
    ]) {
      const response = await visit(path);
      expect(drawn(response), path).toMatch(/^\/b\/el-nido-tours\/./);
      expect(response.headers.get('set-cookie'), path).toBeNull();
    }
  });

  it('passes on only the API calls of its guest pages', async () => {
    const own = '/api/v1/public/organizations/el-nido-tours';
    for (const path of [own, `${own}/bookings/lookup`, `${own}/share-image?v=1`]) {
      expect(getRewrittenUrl(await visit(path)), path).toBe(`${API}${path}`);
    }
    for (const path of [
      '/api',
      '/api/auth/sign-in/email',
      '/api/auth/get-session',
      '/api/v1/me',
      '/api/v1/organizations/01a28846-46ce-75d2-ac01-3366bb358c05',
      '/api/v1/webhooks/paymongo/x',
      '/api/v1/public/domains/elnido.example',
      '/api/v1/public/organizations/other-tours',
      '/api/v1/public/organizations/el-nido-tours-2',
      `${own}/../other-tours`,
      `${own}/%2e%2e/%2e%2e/%2e%2e/me`,
    ]) {
      const response = await visit(path);
      expect(response.status, path).toBe(404);
      expect(isRewrite(response), path).toBe(false);
    }
  });

  it('sends its other address, and links under /b, to the main one', async () => {
    const to = async (path: string, host?: string) => {
      const response = await visit(path, host);
      expect(response.status).toBe(307);
      return getRedirectUrl(response);
    };
    expect(await to('/services/x?date=1', 'www.elnido.example')).toBe(
      'https://elnido.example/services/x?date=1',
    );
    expect(await to('/b/el-nido-tours')).toBe('https://elnido.example/');
    expect(await to('/b/el-nido-tours/bookings/ABCD2345?t=tok')).toBe(
      'https://elnido.example/bookings/ABCD2345?t=tok',
    );
    // A path that looks like another site stays a path.
    expect(await to('//evil.example/x', 'www.elnido.example')).toBe(
      'https://elnido.example//evil.example/x',
    );
  });

  it('sends guests to the page on Kumpas when the business left the Website plan', async () => {
    answer.body = { ...SHOP, onPlan: false };
    for (const [path, page] of [
      ['/', ''],
      ['/find', '/find'],
      ['/b/el-nido-tours/find', '/find'],
    ] as const) {
      expect(getRedirectUrl(await visit(path))).toBe(`${KUMPAS}/b/el-nido-tours${page}`);
    }
    expect((await visit('/api/v1/public/organizations/el-nido-tours')).status).toBe(404);
  });

  it('protects its pages like the ones on Kumpas', async () => {
    const page = await visit('/services/x');
    const policy = page.headers.get('content-security-policy');
    expect(policy).toContain("frame-ancestors 'none'");
    expect(page.headers.get('x-middleware-request-content-security-policy')).toBe(policy);
    expect(page.headers.get('cross-origin-opener-policy')).toBe('unsafe-none');
    expect(page.headers.get('referrer-policy')).toBeNull();
    const booking = await visit('/bookings/ABCD2345?t=tok');
    expect(booking.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('is nobody’s, or unavailable, without a live domain', async () => {
    answer = { status: 404, body: {} };
    expect((await visit('/', 'nobody.example')).status).toBe(404);
    for (const status of [500, 429]) {
      answer = { status, body: {} };
      expect((await visit('/', 'elsewhere.example')).status).toBe(503);
    }
  });
});

describe('Kumpas’s own address', () => {
  it('shows Kumpas, and never believes a browser’s own marker', async () => {
    for (const host of ['kumpas.example', 'localhost:3000', '127.0.0.1:3000']) {
      const response = await visit('/sign-in', host, { 'x-kumpas-own-domain': '1' });
      expect(isRewrite(response), host).toBe(false);
      expect(response.headers.get('x-middleware-override-headers'), host).not.toContain(
        'x-kumpas-own-domain',
      );
    }
    expect(api).not.toHaveBeenCalled();
  });

  it('is every host when PUBLIC_ORIGIN is not set', async () => {
    vi.stubEnv('PUBLIC_ORIGIN', '');
    expect(isRewrite(await visit('/sign-in', 'anything.example'))).toBe(false);
    expect(api).not.toHaveBeenCalled();
  });

  it('is read from what the reverse proxy says first', () => {
    const at = (headers: Record<string, string>) =>
      requestAddress({ headers: new Headers(headers), url: 'http://localhost:3000/' });
    expect(at({ host: 'web:3000', 'x-forwarded-host': 'ElNido.example' })).toEqual({
      protocol: 'http',
      host: 'elnido.example',
      port: '',
    });
    expect(at({ host: 'elnido.example.:3200', 'x-forwarded-proto': 'https' })).toEqual({
      protocol: 'https',
      host: 'elnido.example',
      port: ':3200',
    });
    expect(isKumpasHost('sub.kumpas.example', KUMPAS)).toBe(false);
  });
});

describe('findBusinessDomain', () => {
  const find = (host = SHOP.mainHost) => findBusinessDomain(API, host, '10.1.2.3');

  it('asks once in a while, for the visitor, and keeps serving while the API is away', async () => {
    vi.useFakeTimers();
    expect(await find()).toEqual(SHOP);
    expect(await find()).toEqual(SHOP);
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0]?.[0]).toBe(`${API}/api/v1/public/domains/elnido.example`);
    expect(api.mock.calls[0]?.[1]?.headers).toEqual({ 'x-forwarded-for': '10.1.2.3' });

    vi.advanceTimersByTime(DOMAIN_CACHE_MS);
    answer.status = 503;
    expect(await find()).toEqual(SHOP);
    vi.advanceTimersByTime(DOMAIN_STALE_MS);
    expect(await find()).toBe('unavailable');

    answer = { status: 404, body: {} };
    expect(await find()).toBeNull();
  });

  it('does not ask about names that cannot be a domain', async () => {
    for (const host of ['', 'web', '10.0.0.1/x', 'a b.com', '..', 'x.com%2f', '[::2]']) {
      expect(await find(host), host).toBeNull();
    }
    expect(api).not.toHaveBeenCalled();
  });

  it('keeps a limited number of names', async () => {
    for (let i = 0; i <= DOMAIN_CACHE_MAX; i++) await find(`n${i}.example`);
    api.mockClear();
    await find(`n${DOMAIN_CACHE_MAX}.example`);
    expect(api).not.toHaveBeenCalled();
    await find('n0.example');
    expect(api).toHaveBeenCalledTimes(1);
  });
});
