import { describe, expect, it } from 'vitest';
import { can, type OrganizationAction } from '../../src/organizations/permissions';

// ADR-0012: the full matrix, so a change to any role is a deliberate test change.
const MATRIX: Record<OrganizationAction, [owner: boolean, admin: boolean, staff: boolean]> = {
  'organization:view': [true, true, true],
  'bookings:manage': [true, true, true],
  'customers:manage': [true, true, true],
  'services:manage': [true, true, false],
  'settings:manage': [true, true, false],
  'members:view': [true, true, false],
  'staff:manage': [true, true, false],
  'admins:manage': [true, false, false],
  'ownership:transfer': [true, false, false],
  'billing:manage': [true, false, false],
  'organization:delete': [true, false, false],
};

describe('can', () => {
  it.each(Object.entries(MATRIX))('%s', (action, [owner, admin, staff]) => {
    const a = action as OrganizationAction;
    expect(can('OWNER', a)).toBe(owner);
    expect(can('ADMIN', a)).toBe(admin);
    expect(can('STAFF', a)).toBe(staff);
  });
});
