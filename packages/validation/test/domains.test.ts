import { describe, expect, it } from 'vitest';
import { domainNameSchema, domainPrefix } from '../src/index';

describe('a domain name', () => {
  it.each([
    ['elnidotours.com', 'elnidotours.com'],
    ['  https://WWW.ElNidoTours.com/ ', 'elnidotours.com'],
    ['elnidotours.com.ph', 'elnidotours.com.ph'],
    ['book.elnidotours.com.', 'book.elnidotours.com'],
    ['xn--nio-8ma.ph', 'xn--nio-8ma.ph'],
  ])('reads %j', (typed, hostname) => {
    expect(domainNameSchema.parse(typed)).toBe(hostname);
  });

  it.each([
    '',
    'elnidotours',
    'com.ph',
    'www.com',
    'www.www.example.com',
    '203.0.113.10',
    'localhost:3000',
    'elnido tours.com',
    'elnidotours.com/book',
    'elnidotours.com?x=1',
    'user@elnidotours.com',
    '*.elnidotours.com',
    '-elnido.com',
    '_kumpas.elnidotours.com',
    'elnido..com',
    'niño.ph',
    `${'a'.repeat(64)}.com`,
    `${'a.'.repeat(130)}com`,
    'elnidotours.com\nserver_name evil.com',
  ])('refuses %j', (typed) => {
    expect(domainNameSchema.safeParse(typed).success).toBe(false);
  });
});

it.each([
  ['elnidotours.com', ''],
  ['elnidotours.com.ph', ''],
  ['elnidotours.ph', ''],
  ['book.elnidotours.com', 'book'],
  ['book.elnidotours.com.ph', 'book'],
  ['a.b.elnidotours.ph', 'a.b'],
])('%s has %j in front of the domain bought', (hostname, prefix) => {
  expect(domainPrefix(hostname)).toBe(prefix);
});
