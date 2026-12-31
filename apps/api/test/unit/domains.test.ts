import type { DomainRecordStatus, DomainStatus } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import { checkRecords, type DomainLookup, type RecordCheck } from '../../src/domains/dns';
import { nextStatus } from '../../src/domains/service';

const IP = '203.0.113.10';
const DOMAIN = { hostname: 'tours.test', withWww: true, token: 'abc' };

const dns = (over: Partial<DomainLookup> = {}): DomainLookup => ({
  txt: () => Promise.resolve(['kumpas-verify=abc']),
  ipv4: () => Promise.resolve([IP]),
  ipv6: () => Promise.resolve([]),
  ...over,
});
const statuses = async (over?: Partial<DomainLookup>) =>
  (await checkRecords(dns(over), DOMAIN, IP)).map((check) => check.status);

describe('checking the records', () => {
  it('asks for the proof, the address and www', async () => {
    const asked: string[] = [];
    const ask = (values: string[]) => (name: string) => {
      asked.push(name);
      return Promise.resolve(values);
    };
    const checks = await checkRecords(
      { txt: ask(['kumpas-verify=abc']), ipv4: ask([IP]), ipv6: ask([]) },
      DOMAIN,
      IP,
    );
    expect(checks.map((c) => [c.purpose, c.status])).toEqual([
      ['OWNERSHIP', 'OK'],
      ['ADDRESS', 'OK'],
      ['WWW', 'OK'],
    ]);
    expect(new Set(asked)).toEqual(new Set(['_kumpas.tours.test', 'tours.test', 'www.tours.test']));
  });

  it('needs no www for a part of a domain', async () => {
    const checks = await checkRecords(dns(), { ...DOMAIN, withWww: false }, IP);
    expect(checks.map((c) => c.purpose)).toEqual(['OWNERSHIP', 'ADDRESS']);
  });

  it('finds the proof among other values, and refuses one that only contains it', async () => {
    expect(await statuses({ txt: () => Promise.resolve(['other', 'kumpas-verify=abc']) })).toEqual([
      'OK',
      'OK',
      'OK',
    ]);
    expect((await statuses({ txt: () => Promise.resolve(['xkumpas-verify=abcd']) }))[0]).toBe(
      'WRONG',
    );
  });

  it('refuses a second address, on IPv4 or IPv6', async () => {
    const two = await checkRecords(
      dns({ ipv4: () => Promise.resolve([IP, '198.51.100.7']) }),
      DOMAIN,
      IP,
    );
    expect(two[1]).toEqual({
      purpose: 'ADDRESS',
      status: 'WRONG',
      found: [IP, '198.51.100.7'],
    });
    expect((await statuses({ ipv6: () => Promise.resolve(['2001:db8::1']) }))[1]).toBe(
      'EXTRA_IPV6',
    );
    expect(
      (
        await statuses({
          ipv4: () => Promise.resolve([]),
          ipv6: () => Promise.resolve(['2001:db8::1']),
        })
      )[1],
    ).toBe('WRONG');
  });

  it('tells no records from no answer', async () => {
    const none = () => Promise.resolve([]);
    expect(await statuses({ txt: none, ipv4: none })).toEqual(['MISSING', 'MISSING', 'MISSING']);
    const fails = () => Promise.reject(new Error('timeout'));
    expect(await statuses({ txt: fails, ipv4: fails })).toEqual(['UNKNOWN', 'UNKNOWN', 'UNKNOWN']);
  });

  it('keeps little of what DNS says', async () => {
    const [ownership] = await checkRecords(
      dns({ txt: () => Promise.resolve(Array.from({ length: 50 }, () => 'x'.repeat(5000))) }),
      DOMAIN,
      IP,
    );
    expect(ownership?.found).toHaveLength(4);
    expect(ownership?.found[0]).toHaveLength(100);
  });
});

describe('the status after a check', () => {
  const checks = (...s: DomainRecordStatus[]): RecordCheck[] =>
    (['OWNERSHIP', 'ADDRESS', 'WWW'] as const).map((purpose, i) => ({
      purpose,
      status: s[i] ?? 'OK',
      found: [],
    }));
  const next = (status: DomainStatus, useWww: boolean, ...s: DomainRecordStatus[]) =>
    nextStatus({ status, useWww }, checks(...s));

  it('verifies, and brings back, only with every record right', () => {
    expect(next('PENDING', false)).toBe('VERIFIED');
    expect(next('OFF', false)).toBe('LIVE');
    for (const bad of ['MISSING', 'WRONG', 'EXTRA_IPV6', 'UNKNOWN'] as const) {
      expect(next('PENDING', false, 'OK', 'OK', bad)).toBe('PENDING');
      expect(next('OFF', false, bad)).toBe('OFF');
    }
  });

  it('switches a live domain off when its proof or address is wrong', () => {
    expect(next('LIVE', false, 'MISSING')).toBe('OFF');
    expect(next('LIVE', false, 'OK', 'WRONG')).toBe('OFF');
    expect(next('VERIFIED', false, 'OK', 'WRONG')).toBe('PENDING');
  });

  it('keeps a live domain when only the www it does not use is wrong', () => {
    expect(next('LIVE', false, 'OK', 'OK', 'MISSING')).toBe('LIVE');
    expect(next('LIVE', true, 'OK', 'OK', 'MISSING')).toBe('OFF');
  });

  it('changes nothing when DNS does not answer', () => {
    expect(next('LIVE', true, 'UNKNOWN', 'UNKNOWN', 'UNKNOWN')).toBe('LIVE');
    expect(next('VERIFIED', false, 'UNKNOWN')).toBe('VERIFIED');
  });
});
