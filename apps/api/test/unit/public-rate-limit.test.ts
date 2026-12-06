import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { clientIp, clientKey, FixedWindowLimiter, ipv6Prefix64 } from '../../src/public/rate-limit';

function req(forwardedFor?: string | string[]): Request {
  return {
    headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor },
  } as Request;
}

describe('FixedWindowLimiter', () => {
  it('allows max hits per window, then says how long to wait, then resets', () => {
    let now = 1_000_000;
    const limiter = new FixedWindowLimiter({ max: 3, windowMs: 60_000 }, () => now);
    expect([limiter.hit('a'), limiter.hit('a'), limiter.hit('a')]).toEqual([null, null, null]);
    expect(limiter.hit('a')).toBe(60);
    now += 45_500;
    expect(limiter.hit('a')).toBe(15);
    now += 14_500;
    expect(limiter.hit('a')).toBeNull();
  });

  it('drops the oldest key when full, instead of pooling new clients together', () => {
    const limiter = new FixedWindowLimiter({ max: 1, windowMs: 60_000 }, () => 0, 2);
    expect(limiter.hit('a')).toBeNull();
    expect(limiter.hit('b')).toBeNull();
    expect(limiter.hit('c')).toBeNull(); // 'a' dropped
    expect(limiter.hit('d')).toBeNull(); // 'b' dropped; each new client has its own count
    expect(limiter.hit('d')).toBe(60);
    expect(limiter.hit('a')).toBeNull(); // forgotten, so counted afresh
  });

  it('blockedFor reads without counting', () => {
    let now = 0;
    const limiter = new FixedWindowLimiter({ max: 2, windowMs: 10_000 }, () => now);
    expect(limiter.blockedFor('a')).toBeNull();
    limiter.hit('a');
    expect(limiter.blockedFor('a')).toBeNull();
    limiter.hit('a');
    expect(limiter.blockedFor('a')).toBe(10);
    expect(limiter.blockedFor('a')).toBe(10);
    now = 10_000;
    expect(limiter.blockedFor('a')).toBeNull();
  });

  it('keeps a separate count per key', () => {
    const limiter = new FixedWindowLimiter({ max: 1, windowMs: 1000 }, () => 0);
    expect(limiter.hit('a')).toBeNull();
    expect(limiter.hit('a')).toBe(1);
    expect(limiter.hit('b')).toBeNull();
  });
});

describe('clientIp and clientKey', () => {
  it.each(['203.0.113.7', ' 203.0.113.7 ', '2001:db8::1'])('uses the single address %j', (v) => {
    expect(clientIp(req(v))).toBe(v.trim());
  });

  it('keys IPv6 by its /64 network and IPv4-mapped addresses as IPv4', () => {
    expect(clientKey(req('2001:db8:0:1::7'))).toBe('ip6:2001:db8:0:1');
    expect(clientKey(req('2001:DB8:0:1:ffff:1:2:3'))).toBe('ip6:2001:db8:0:1');
    expect(clientKey(req('2001:db8::1'))).toBe('ip6:2001:db8:0:0');
    expect(clientKey(req('::ffff:203.0.113.7'))).toBe('ip:203.0.113.7');
    expect(clientKey(req('203.0.113.7'))).toBe('ip:203.0.113.7');
  });

  it.each([
    ['2001:0db8:0000:0001:0:0:0:1', '2001:db8:0:1'],
    ['::1', '0:0:0:0'],
    ['fe80::', 'fe80:0:0:0'],
    ['1:2:3::', '1:2:3:0'],
    ['1:2:3:4:5:6:7:8', '1:2:3:4'],
    ['64:ff9b::192.0.2.1', '64:ff9b:0:0'],
    ['1:2:3:4:5:6:192.0.2.1', '1:2:3:4'],
    ['::192.0.2.1', '0:0:0:0'],
  ])('ipv6Prefix64(%j) is %j', (ip, prefix) => {
    expect(ipv6Prefix64(ip)).toBe(prefix);
  });

  it.each([undefined, '', '203.0.113.7, 198.51.100.1', 'unknown', '999.1.1.1', ['203.0.113.7']])(
    'has no address for %j, so it shares one key',
    (v) => {
      expect(clientIp(req(v))).toBeNull();
      expect(clientKey(req(v))).toBe('ip:unknown');
    },
  );
});
