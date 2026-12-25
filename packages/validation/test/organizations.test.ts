import { describe, expect, it } from 'vitest';
import {
  PERSON_NAME_MAX_LENGTH,
  personNameSchema,
  isCanonicalTimezone,
  organizationNameSchema,
  organizationSlugSchema,
  organizationsResponseSchema,
  slugCandidate,
  timezoneSchema,
} from '../src/organizations';
import { slugFromName } from '../src/slug';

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

describe('organizationSlugSchema', () => {
  it.each([
    ['island-tours', 'island-tours'],
    [' Island-Tours ', 'island-tours'],
    ['abc', 'abc'],
    ['el-nido-2', 'el-nido-2'],
    ['a'.repeat(40), 'a'.repeat(40)],
  ])('accepts %j', (input, slug) => {
    expect(organizationSlugSchema.parse(input)).toBe(slug);
  });

  it.each([
    'ab',
    'a'.repeat(41),
    '-abc',
    'abc-',
    'ab--cd',
    'ab_cd',
    'ab cd',
    'ab.cd',
    'pal\u00e1wan',
    'admin',
    'Sign-In',
    'b',
    'api',
  ])('refuses %j', (slug) => {
    expect(organizationSlugSchema.safeParse(slug).success).toBe(false);
  });
});

describe('slugFromName', () => {
  it.each([
    ['El Nido Island Tours', 'el-nido-island-tours'],
    ['El Ni\u00f1o Caf\u00e9 & Tours', 'el-nino-cafe-tours'],
    ["  Juan's  Boat -- Rentals!  ", 'juan-s-boat-rentals'],
    ['Coron 360\u00b0 Adventures', 'coron-360-adventures'],
    ['ISLAND\tHOPPERS\nPH', 'island-hoppers-ph'],
    ['AB', 'ab-business'],
    ['Admin', 'admin-business'],
    ['Sign In', 'sign-in-business'],
    ['\u5bbf\u52d9', 'business'],
    ['!!!', 'business'],
  ])('%j gives %j', (name, slug) => {
    expect(slugFromName(name)).toBe(slug);
  });

  it('cuts long names to 40 characters without a hyphen at the end', () => {
    const slug = slugFromName(`${'a'.repeat(39)} tours`);
    expect(slug).toBe('a'.repeat(39));
    expect(slugFromName('word '.repeat(20)).length).toBeLessThanOrEqual(40);
  });

  it.each([
    'El Nido Island Tours',
    'AB',
    'Admin',
    '\u5bbf\u52d9',
    'x'.repeat(100),
    'Caf\u00e9 \u00c5ngstr\u00f6m \u00df \u0130stanbul',
  ])('always gives an address the schema accepts: %j', (name) => {
    const slug = slugFromName(name);
    expect(organizationSlugSchema.parse(slug)).toBe(slug);
  });
});

describe('slugCandidate', () => {
  it('adds -2, -3 and so on, within 40 characters', () => {
    expect(slugCandidate('island-tours', 1)).toBe('island-tours');
    expect(slugCandidate('island-tours', 2)).toBe('island-tours-2');
    expect(slugCandidate('island-tours', 12)).toBe('island-tours-12');
    const long = `${'a'.repeat(37)}-bc`;
    expect(slugCandidate(long, 2)).toBe(`${'a'.repeat(37)}-2`);
    expect(slugCandidate(long, 2).length).toBeLessThanOrEqual(40);
    expect(organizationSlugSchema.safeParse(slugCandidate('a'.repeat(40), 100)).success).toBe(true);
  });
});
