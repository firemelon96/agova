import { describe, expect, it } from 'vitest';
import { isAppPath } from '../src/components/site-chrome';
import {
  activeSection,
  breadcrumb,
  initials,
  organizationSections,
  requestBadge,
} from '../src/lib/organization-sections';

const ORG = '019a0000-0000-7000-8000-000000000001';
const keys = (
  permissions: Parameters<typeof organizationSections>[1],
  plan: Parameters<typeof organizationSections>[2] = 'WEBSITE',
) => organizationSections(ORG, permissions, plan).map((s) => s.key);

describe('organizationSections', () => {
  it('shows each role only the sections it may use', () => {
    // Staff: no bookings, members or payments.
    expect(keys(['organization:view'])).toEqual(['overview', 'departures', 'services', 'website']);
    expect(keys(['organization:view', 'bookings:manage', 'members:view'])).toEqual([
      'overview',
      'bookings',
      'departures',
      'services',
      'website',
      'members',
    ]);
    expect(keys(['organization:view', 'gateway:manage'])).toContain('payments');
  });

  it('shows Website on the Website plan and Business details otherwise, to every role', () => {
    const roles = [
      ['organization:view'],
      ['organization:view', 'settings:manage', 'bookings:manage', 'members:view'],
      ['organization:view', 'settings:manage', 'billing:manage', 'gateway:manage'],
    ] as const;
    for (const permissions of roles) {
      expect(keys(permissions, 'WEBSITE')).toContain('website');
      expect(keys(permissions, 'WEBSITE')).not.toContain('business-details');
      expect(keys(permissions, 'BOOKING_PAGE')).toContain('business-details');
      expect(keys(permissions, 'BOOKING_PAGE')).not.toContain('website');
    }
    const details = organizationSections(ORG, [], 'BOOKING_PAGE').find(
      (s) => s.key === 'business-details',
    );
    expect(details).toMatchObject({ label: 'Business details', href: `/o/${ORG}/public-page` });
  });

  it('links into the organization', () => {
    expect(organizationSections(ORG, [], 'WEBSITE')[0]).toEqual({
      key: 'overview',
      label: 'Overview',
      href: `/o/${ORG}`,
    });
  });
});

describe('activeSection', () => {
  const sections = organizationSections(ORG, ['bookings:manage'], 'WEBSITE');
  it('picks the most specific section, including pages below it', () => {
    expect(activeSection(`/o/${ORG}`, sections)).toBe('overview');
    expect(activeSection(`/o/${ORG}/bookings`, sections)).toBe('bookings');
    expect(activeSection(`/o/${ORG}/bookings/new`, sections)).toBe('bookings');
    expect(activeSection(`/o/${ORG}/services/abc`, sections)).toBe('services');
  });

  it('keeps the website and the business details in one section on either plan', () => {
    const onBookingPage = organizationSections(ORG, [], 'BOOKING_PAGE');
    for (const path of ['/public-page', '/website', '/website/preview']) {
      expect(activeSection(`/o/${ORG}${path}`, sections), path).toBe('website');
      expect(activeSection(`/o/${ORG}${path}`, onBookingPage), path).toBe('business-details');
    }
    expect(activeSection(`/o/${ORG}/websitex`, onBookingPage)).toBe('overview');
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
    for (const p of ['/account', `/o/${ORG}`, `/o/${ORG}/bookings`, '/platform'])
      expect(isAppPath(p), p).toBe(true);
    for (const p of [
      '/',
      '/sign-in',
      '/b/island-tours',
      '/status',
      '/accounts',
      '/organizations',
      '/platforms',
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

describe('breadcrumb', () => {
  const all = (plan: 'WEBSITE' | 'BOOKING_PAGE') =>
    organizationSections(ORG, ['organization:view', 'bookings:manage'], plan);
  const at = (path: string, plan: 'WEBSITE' | 'BOOKING_PAGE' = 'WEBSITE') => {
    const crumb = breadcrumb(`/o/${ORG}${path}`, ORG, all(plan));
    return crumb && { section: crumb.section.label, href: crumb.section.href, page: crumb.page };
  };

  it('names the Overview too', () => {
    expect(at('')).toEqual({ section: 'Overview', href: `/o/${ORG}`, page: null });
  });

  it('names the section, and the page below it with the section as a link', () => {
    expect(at('/bookings')).toEqual({
      section: 'Bookings',
      href: `/o/${ORG}/bookings`,
      page: null,
    });
    expect(at('/bookings/new')?.page).toBe('New booking');
    expect(at('/bookings/019a0000-0000-7000-8000-00000000000b')?.page).toBe('Booking');
    expect(at('/services/new')?.page).toBe('New service');
    expect(at('/services/019a0000-0000-7000-8000-00000000000c')?.page).toBe('Service');
    expect(at('/website/preview')?.page).toBe('Preview');
  });

  it('puts the website under Business details on the Booking page plan', () => {
    expect(at('/website')).toEqual({ section: 'Website', href: `/o/${ORG}/website`, page: null });
    expect(at('/website', 'BOOKING_PAGE')).toEqual({
      section: 'Business details',
      href: `/o/${ORG}/public-page`,
      page: 'Website',
    });
  });

  it('leaves unknown deeper pages to the section alone', () => {
    expect(at('/bookings/a/b')?.page).toBeNull();
  });
});
