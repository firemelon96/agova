import { describe, expect, it } from 'vitest';
import {
  PERSON_NAME_MAX_LENGTH,
  personNameSchema,
  isCanonicalTimezone,
  organizationNameSchema,
  organizationsResponseSchema,
  timezoneSchema,
} from '../src/organizations';

describe('timezoneSchema', () => {
  it.each(['Asia/Manila', 'UTC', 'America/New_York', ' Asia/Manila '])('accepts %j', (tz) => {
    expect(timezoneSchema.parse(tz)).toBe(tz.trim());
  });

  it.each(['', 'Mars/Base', 'US/Pacific', 'asia/manila', '+08:00'])('refuses %j', (tz) => {
    expect(timezoneSchema.safeParse(tz).success).toBe(false);
  });

  it('exposes the same check', () => {
    expect(isCanonicalTimezone('Asia/Manila')).toBe(true);
    expect(isCanonicalTimezone('Etc/GMT+8')).toBe(false);
  });
});

describe('organizationNameSchema', () => {
  it('trims and limits the name', () => {
    expect(organizationNameSchema.parse('  Island Tours ')).toBe('Island Tours');
    expect(organizationNameSchema.safeParse('   ').success).toBe(false);
    expect(organizationNameSchema.safeParse('x'.repeat(201)).success).toBe(false);
  });
});

describe('organizationsResponseSchema', () => {
  it('refuses an unknown role', () => {
    const body = {
      organizations: [{ id: '019a0000-0000-7000-8000-000000000001', name: 'A', role: 'VIEWER' }],
    };
    expect(organizationsResponseSchema.safeParse(body).success).toBe(false);
  });
});

describe('personNameSchema', () => {
  it(`accepts up to ${PERSON_NAME_MAX_LENGTH} characters, trimmed`, () => {
    expect(personNameSchema.parse(`  ${'A'.repeat(PERSON_NAME_MAX_LENGTH)} `)).toHaveLength(
      PERSON_NAME_MAX_LENGTH,
    );
  });

  it('refuses longer, blank and multi-line names', () => {
    expect(personNameSchema.safeParse('A'.repeat(PERSON_NAME_MAX_LENGTH + 1)).success).toBe(false);
    expect(personNameSchema.safeParse('   ').success).toBe(false);
    expect(personNameSchema.safeParse('Ana\nhttps://evil.example').success).toBe(false);
    expect(personNameSchema.safeParse('Ana\u202Eevil').success).toBe(false);
  });
});
