import type { OrganizationSummary } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  lastOrganizationCookie,
  rememberedOrganization,
  startDestination,
} from '../src/lib/last-organization';

const A = '019a0000-0000-7000-8000-00000000000a';
const B = '019a0000-0000-7000-8000-00000000000b';
const org = (id: string): OrganizationSummary => ({
  id,
  name: `Org ${id.slice(-1)}`,
  role: 'OWNER',
});

describe('rememberedOrganization', () => {
  it('uses the last one opened while the user still belongs to it', () => {
    expect(rememberedOrganization([org(A), org(B)], B)?.id).toBe(B);
  });

  it('ignores an organization the user left, falling back to their only one', () => {
    expect(rememberedOrganization([org(A), org(B)], 'gone')).toBeNull();
    expect(rememberedOrganization([org(A)], B)?.id).toBe(A);
    expect(rememberedOrganization([], A)).toBeNull();
  });
});

describe('startDestination (owner decisions, 2026-12-08)', () => {
  it('goes straight into the only organization', () => {
    expect(startDestination([org(A)], undefined)).toEqual({ kind: 'organization', id: A });
    expect(startDestination([org(A)], B)).toEqual({ kind: 'organization', id: A });
  });

  it('lets someone with several choose, marking the last one opened', () => {
    expect(startDestination([org(A), org(B)], B)).toEqual({ kind: 'choose', lastId: B });
    expect(startDestination([org(A), org(B)], undefined)).toEqual({ kind: 'choose', lastId: null });
  });

  it('explains when there is none', () => {
    expect(startDestination([], A)).toEqual({ kind: 'none' });
  });
});

describe('lastOrganizationCookie', () => {
  it('holds only the id, for a year, sent on same-site navigation', () => {
    expect(lastOrganizationCookie(A, false)).toBe(
      `agova_last_org=${A}; Path=/; Max-Age=31536000; SameSite=Lax`,
    );
    expect(lastOrganizationCookie(A, true)).toMatch(/; Secure$/);
  });
});
