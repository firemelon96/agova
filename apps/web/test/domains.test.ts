import type { DomainRecord, DomainResponse } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  getDomain,
  readDomain,
  recordHelp,
  recordsSummary,
  showsDomainTab,
} from '../src/lib/domains';

const record = (over: Partial<DomainRecord> = {}): DomainRecord => ({
  purpose: 'ADDRESS',
  type: 'A',
  name: '@',
  fullName: 'tours.test',
  value: '203.0.113.10',
  status: 'OK',
  found: [],
  ...over,
});
const domain: NonNullable<DomainResponse['domain']> = {
  hostname: 'tours.test',
  mainHost: 'tours.test',
  withWww: true,
  useWww: false,
  status: 'PENDING',
  records: [record()],
  lastCheckedAt: null,
  offAt: null,
};

describe('getDomain', () => {
  const answer = (status: number, body: unknown): typeof fetch => {
    return () => Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  const read = (fetchImpl: typeof fetch, cookie: string | null = 'c=1') =>
    getDomain('http://api.test', cookie, 'org', fetchImpl);

  it('reads the answer, and what kept it from one', async () => {
    const body = { available: true, domain };
    expect(await read(answer(200, body))).toEqual({ state: 'ok', ...body });
    expect(await read(answer(200, { nope: 1 }))).toEqual({ state: 'unavailable' });
    expect(await read(answer(401, {}))).toEqual({ state: 'signed-out' });
    expect(await read(answer(404, {}))).toEqual({ state: 'not-found' });
    expect(await read(answer(200, body), null)).toEqual({ state: 'signed-out' });
    expect(await read(() => Promise.reject(new Error('down')))).toEqual({ state: 'unavailable' });
  });
});

it('shows the tab on the Website plan where domains are on, and wherever there is a domain', () => {
  const none = { state: 'ok', available: true, domain: null } as const;
  expect(showsDomainTab(none, true)).toBe(true);
  expect(showsDomainTab(none, false)).toBe(false);
  expect(showsDomainTab({ ...none, available: false }, true)).toBe(false);
  expect(showsDomainTab({ state: 'ok', available: false, domain }, false)).toBe(true);
  expect(showsDomainTab({ state: 'unavailable' }, true)).toBe(false);
});

it('says what to do about a record', () => {
  expect(recordHelp(record())).toBeNull();
  expect(recordHelp(record({ status: 'MISSING' }))).toBeNull();
  expect(recordHelp(record({ status: 'WRONG', found: ['198.51.100.7'] }))).toBe(
    'Now: 198.51.100.7. Change it to the value shown.',
  );
  expect(recordHelp(record({ status: 'EXTRA_IPV6', found: ['2001:db8::1'] }))).toContain(
    'Remove the AAAA record (2001:db8::1)',
  );
  expect(recordHelp(record({ status: 'UNKNOWN' }))).toContain('Try again');
});

it('names Cloudflare’s proxy when that is what hides the address', () => {
  const help = (...found: string[]) => recordHelp(record({ status: 'WRONG', found }));
  const PROXY = 'turn the orange cloud off (DNS only)';
  expect(help('104.21.67.78', '172.67.218.111')).toContain(PROXY);
  expect(help('104.21.67.78', '172.67.218.111')).toContain('Now: 104.21.67.78, 172.67.218.111.');
  // The first and last address of a range, and the ones just outside.
  expect(help('172.64.0.0')).toContain(PROXY);
  expect(help('172.71.255.255')).toContain(PROXY);
  expect(help('172.63.255.255')).not.toContain(PROXY);
  expect(help('172.72.0.0')).not.toContain(PROXY);
  // Another address as well means a second record, not only the proxy.
  expect(help('104.21.67.78', '198.51.100.7')).not.toContain(PROXY);
  expect(help('2606:4700::1')).not.toContain(PROXY);
  expect(help('kumpas-verify=old')).not.toContain(PROXY);
  expect(help()).not.toContain(PROXY);
});

it('sums the records up', () => {
  const of = (...all: DomainRecord['status'][]) =>
    recordsSummary(all.map((status) => record({ status })));
  expect(of('OK', 'WRONG', 'MISSING')).toBe('1 of 3 found. 1 needs a change.');
  expect(of('OK', 'WRONG', 'EXTRA_IPV6')).toBe('1 of 3 found. 2 need a change.');
  expect(of('UNCHECKED', 'UNCHECKED')).toBe('0 of 2 found.');
});

it('suggests a part of a main domain only', () => {
  expect(readDomain('https://www.Tours.com.ph')).toEqual({
    name: 'tours.com.ph',
    book: 'book.tours.com.ph',
  });
  expect(readDomain('shop.tours.com')).toEqual({ name: 'shop.tours.com', book: null });
  expect(readDomain('tours')).toBeNull();
});
