import { describe, expect, it } from 'vitest';
import { isAppPath } from '../src/components/site-chrome';
import {
  activeSection,
  initials,
  organizationSections,
  requestBadge,
} from '../src/lib/organization-sections';

const ORG = '019a0000-0000-7000-8000-000000000001';
const keys = (permissions: Parameters<typeof organizationSections>[1]) =>
  organizationSections(ORG, permissions).map((s) => s.key);

describe('organizationSections', () => {
  it('shows each role only the sections it may use', () => {
    // Staff: no bookings, members or payments.
    expect(keys(['organization:view'])).toEqual([
      'overview',
      'departures',
      'services',
      'public-page',
      'website',
    ]);
    expect(keys(['organization:view', 'bookings:manage', 'members:view'])).toEqual([
      'overview',
      'bookings',
      'departures',
      'services',
      'public-page',
      'website',
      'members',
    ]);
    expect(keys(['organization:view', 'gateway:manage'])).toContain('payments');
  });

  it('links into the organization', () => {
    expect(organizationSections(ORG, [])[0]).toEqual({
      key: 'overview',
      label: 'Overview',
      href: `/o/${ORG}`,
    });
  });
});

describe('activeSection', () => {
  const sections = organizationSections(ORG, ['bookings:manage']);
  it('picks the most specific section, including pages below it', () => {
    expect(activeSection(`/o/${ORG}`, sections)).toBe('overview');
    expect(activeSection(`/o/${ORG}/bookings`, sections)).toBe('bookings');
    expect(activeSection(`/o/${ORG}/bookings/new`, sections)).toBe('bookings');
    expect(activeSection(`/o/${ORG}/services/abc`, sections)).toBe('services');
  });

  it('does not match a section by a shared prefix only', () => {
    expect(activeSection(`/o/${ORG}/bookingsx`, sections)).toBe('overview');
    expect(activeSection('/account', sections)).toBeNull();
  });
});

describe('initials', () => {
  it('uses the first and last names', () => {
    expect(initials('Ana Reyes')).toBe('AR');
    expect(initials('Ana Maria de la Cruz')).toBe('AC');
    expect(initials('ana')).toBe('A');
    expect(initials('   ')).toBe('?');
  });
});

describe('isAppPath', () => {
  it('frames only the signed-in app', () => {
    for (const p of ['/account', `/o/${ORG}`, `/o/${ORG}/bookings`])
      expect(isAppPath(p), p).toBe(true);
    for (const p of [
      '/',
      '/sign-in',
      '/b/island-tours',
      '/status',
      '/accounts',
      '/organizations',
    ]) {
      expect(isAppPath(p), p).toBe(false);
    }
  });
});

describe('requestBadge', () => {
  it('shows nothing for no requests or an unknown count', () => {
    expect(requestBadge(0)).toBeNull();
    expect(requestBadge(null)).toBeNull();
  });

  it('shows the count, capped at 99+', () => {
    expect(requestBadge(1)).toBe('1');
    expect(requestBadge(99)).toBe('99');
    expect(requestBadge(100)).toBe('99+');
  });
});
