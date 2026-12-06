import { bookingReferenceSchema } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  bookingLinkKey,
  bookingToken,
  contactMatches,
  maskEmail,
  maskPhone,
} from '../../src/public/bookings';

const ORG = '01900000-0000-7000-8000-000000000001';
const BOOKING = '01900000-0000-7000-8000-000000000002';

describe('booking link tokens', () => {
  const key = bookingLinkKey('a-very-long-auth-secret-value-0123456789');

  it('are stable for one booking, and differ per booking, organization and secret', () => {
    const token = bookingToken(key, ORG, BOOKING);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(bookingToken(key, ORG, BOOKING)).toBe(token);
    expect(bookingToken(key, ORG, `${BOOKING.slice(0, -1)}3`)).not.toBe(token);
    expect(bookingToken(key, `${ORG.slice(0, -1)}9`, BOOKING)).not.toBe(token);
    const otherKey = bookingLinkKey('another-long-auth-secret-value-0123456789');
    expect(bookingToken(otherKey, ORG, BOOKING)).not.toBe(token);
  });

  it('use a key that is not the auth secret itself', () => {
    expect(key.toString('utf8')).not.toContain('auth-secret');
    expect(key).toHaveLength(32);
  });
});

describe('masking', () => {
  it.each([
    ['0917 123 4567', '•••• 4567'],
    ['+63 (917) 765-4321', '•••• 4321'],
  ])('maskPhone(%j)', (phone, masked) => {
    expect(maskPhone(phone)).toBe(masked);
  });

  it.each([
    ['juan@example.test', 'j•••@example.test'],
    ['a@b.co', 'a•••@b.co'],
  ])('maskEmail(%j)', (email, masked) => {
    expect(maskEmail(email)).toBe(masked);
  });
});

describe('contactMatches', () => {
  const phone = '0917 123 4567';
  const email = 'juan@example.test';

  it.each([
    '0917 123 4567',
    '09171234567',
    '+63 917 123 4567',
    '(0917) 123-4567',
    ' JUAN@Example.TEST ',
  ])('accepts %j', (contact) => {
    expect(contactMatches(contact, phone, email)).toBe(true);
  });

  it.each(['0917 123 4568', '4567', '123 4567', 'juan@example.tes', '', 'juan'])(
    'refuses %j',
    (contact) => {
      expect(contactMatches(contact, phone, email)).toBe(false);
    },
  );

  it('refuses an email when the booking has none', () => {
    expect(contactMatches('juan@example.test', phone, null)).toBe(false);
  });
});

describe('bookingReferenceSchema', () => {
  it.each([
    ['ABCD2345', 'ABCD2345'],
    [' abcd-2345 ', 'ABCD2345'],
    ['abcd 2345', 'ABCD2345'],
  ])('accepts %j', (input, reference) => {
    expect(bookingReferenceSchema.parse(input)).toBe(reference);
  });

  it.each(['ABCD234', 'ABCD23456', 'ABCD0123', 'ABCDI234', 'ABCDO234', 'ABCD234!'])(
    'refuses %j',
    (input) => {
      expect(bookingReferenceSchema.safeParse(input).success).toBe(false);
    },
  );
});
