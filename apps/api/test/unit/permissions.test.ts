import { describe, expect, it } from 'vitest';
import {
  can,
  canChangeRole,
  canManageRole,
  canRemove,
  permissionsFor,
  type OrganizationAction,
} from '../../src/organizations/permissions';

// ADR-0012: the full matrix, so a change to any role is a deliberate test change.
const MATRIX: Record<OrganizationAction, [owner: boolean, admin: boolean, staff: boolean]> = {
  'organization:view': [true, true, true],
  'bookings:manage': [true, true, true],
  'bookings:export': [true, true, false],
  'payments:adjust': [true, true, false],
  'customers:manage': [true, true, true],
  'services:manage': [true, true, false],
  'settings:manage': [true, true, false],
  'members:view': [true, true, false],
  'staff:manage': [true, true, false],
  'admins:manage': [true, false, false],
  'ownership:transfer': [true, false, false],
  'billing:manage': [true, false, false],
  'gateway:manage': [true, false, false],
  'revenue:view': [true, true, false],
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

describe('member management rules', () => {
  const roles = ['OWNER', 'ADMIN', 'STAFF'] as const;

  it('canManageRole: owners manage admins and staff, admins manage staff, nobody manages the owner', () => {
    const table = roles.map((actor) => roles.map((target) => canManageRole(actor, target)));
    expect(table).toEqual([
      [false, true, true],
      [false, false, true],
      [false, false, false],
    ]);
  });

  it('canChangeRole: only the owner moves members between admin and staff', () => {
    expect(canChangeRole('OWNER', 'STAFF', 'ADMIN')).toBe(true);
    expect(canChangeRole('OWNER', 'ADMIN', 'STAFF')).toBe(true);
    expect(canChangeRole('ADMIN', 'STAFF', 'ADMIN')).toBe(false);
    expect(canChangeRole('ADMIN', 'ADMIN', 'STAFF')).toBe(false);
    expect(canChangeRole('OWNER', 'OWNER', 'ADMIN')).toBe(false);
  });

  it('canRemove: anyone but the owner may leave', () => {
    expect(canRemove('OWNER', 'OWNER', true)).toBe(false);
    expect(canRemove('ADMIN', 'ADMIN', true)).toBe(true);
    expect(canRemove('STAFF', 'STAFF', true)).toBe(true);
    expect(canRemove('ADMIN', 'ADMIN', false)).toBe(false);
    expect(canRemove('ADMIN', 'STAFF', false)).toBe(true);
  });

  it('permissionsFor lists exactly what can() allows', () => {
    for (const role of roles) {
      const listed = permissionsFor(role);
      for (const action of Object.keys(MATRIX) as OrganizationAction[]) {
        expect(listed.includes(action)).toBe(can(role, action));
      }
    }
  });
});
