import type { OrganizationRole } from '@agova/validation';

/**
 * What each role may do in its organization (ADR-0012). This is the only place that maps roles
 * to actions: routes ask `can(role, action)` instead of comparing roles themselves.
 */
export type OrganizationAction =
  | 'organization:view'
  | 'bookings:manage'
  | 'customers:manage'
  | 'services:manage'
  | 'settings:manage'
  | 'members:view'
  | 'staff:manage'
  | 'admins:manage'
  | 'ownership:transfer'
  | 'billing:manage'
  | 'organization:delete';

const STAFF: readonly OrganizationAction[] = [
  'organization:view',
  'bookings:manage',
  'customers:manage',
];

const ADMIN: readonly OrganizationAction[] = [
  ...STAFF,
  'services:manage',
  'settings:manage',
  'members:view',
  'staff:manage',
];

const OWNER: readonly OrganizationAction[] = [
  ...ADMIN,
  'admins:manage',
  'ownership:transfer',
  'billing:manage',
  'organization:delete',
];

const PERMISSIONS: Record<OrganizationRole, ReadonlySet<OrganizationAction>> = {
  OWNER: new Set(OWNER),
  ADMIN: new Set(ADMIN),
  STAFF: new Set(STAFF),
};

export function can(role: OrganizationRole, action: OrganizationAction): boolean {
  return PERMISSIONS[role].has(action);
}
