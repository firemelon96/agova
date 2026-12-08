'use client';

import { useEffect } from 'react';
import { lastOrganizationCookie } from '@/lib/last-organization';

/**
 * Remembers the organization being viewed, so sign-in and the account page come back to it (owner
 * decisions, 2026-12-08). Runs only once the page has opened, so link prefetches do not count.
 */
export function RememberOrganization({ organizationId }: { organizationId: string }) {
  useEffect(() => {
    document.cookie = lastOrganizationCookie(organizationId, location.protocol === 'https:');
  }, [organizationId]);
  return null;
}
