import type { AssignableRole, OrganizationAction, OrganizationRole } from '@agova/validation';

export type { OrganizationAction };

/**
 * What each role may do in its organization (ADR-0012). This is the only place that maps roles
 * to actions: routes ask `can(role, action)` instead of comparing roles themselves.
 */
const STAFF: readonly OrganizationAction[] = [
  'organization:view',
  'bookings:manage',
  'customers:manage',
];

const ADMIN: readonly OrganizationAction[] = [
  ...STAFF,
  // Staff record payments (bookings:manage); voiding and refunds are kept from whoever took the
  // money (owner decision, 2026-12-06).
  'payments:adjust',
  'services:manage',
  'settings:manage',
  'members:view',
  'staff:manage',
  // Revenue totals are for whoever manages the money (ADR-0016 decision 3).
  'revenue:view',
  // A CSV holds every guest's contact details in it, so taking one out of Kumpas is for whoever
  // manages the business; staff see bookings on screen (owner decision, 2026-12-20).
  'bookings:export',
];

const OWNER: readonly OrganizationAction[] = [
  ...ADMIN,
  'admins:manage',
  'ownership:transfer',
  'billing:manage',
  // The business's own payment account holds its money (PD-006, ADR-0005): the owner only.
  'gateway:manage',
  'organization:delete',
];

const PERMISSIONS: Record<OrganizationRole, readonly OrganizationAction[]> = {
  OWNER,
  ADMIN,
  STAFF,
};

const PERMISSION_SETS: Record<OrganizationRole, ReadonlySet<OrganizationAction>> = {
  OWNER: new Set(OWNER),
  ADMIN: new Set(ADMIN),
  STAFF: new Set(STAFF),
};

export function can(role: OrganizationRole, action: OrganizationAction): boolean {
  return PERMISSION_SETS[role].has(action);
}

/** Every action the role allows, for clients that show or hide navigation. */
export function permissionsFor(role: OrganizationRole): OrganizationAction[] {
  return [...PERMISSIONS[role]];
}

/**
 * Whether `actor` may add, remove, or give a role to a member with `target` role. Staff need
 * `staff:manage`, admins need `admins:manage`, and nobody manages the owner (step 3 transfers
 * ownership).
 */
export function canManageRole(actor: OrganizationRole, target: OrganizationRole): boolean {
  if (target === 'OWNER') return false;
  return can(actor, target === 'ADMIN' ? 'admins:manage' : 'staff:manage');
}

/** Changing a role means managing both the old and the new role. */
export function canChangeRole(
  actor: OrganizationRole,
  from: OrganizationRole,
  to: AssignableRole,
): boolean {
  return canManageRole(actor, from) && canManageRole(actor, to);
}

/** Members may leave, except the owner; removing someone else needs `canManageRole`. */
export function canRemove(
  actor: OrganizationRole,
  target: OrganizationRole,
  isSelf: boolean,
): boolean {
  return isSelf ? target !== 'OWNER' : canManageRole(actor, target);
}
