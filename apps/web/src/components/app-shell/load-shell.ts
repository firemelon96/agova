import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getServerEnv } from '@/env';
import { getRequests } from '@/lib/bookings';
import { getCurrentUser } from '@/lib/current-user';
import { LAST_ORGANIZATION_COOKIE, rememberedOrganization } from '@/lib/last-organization';
import { getOrganization, getOrganizations } from '@/lib/organizations';
import type { AppSidebarProps } from './app-sidebar';

/**
 * What the signed-in app's frame needs: who is signed in, their organizations, and the
 * organization to show: the one in the address, or on /account the one last opened (owner
 * decision, 2026-12-08). Signed out goes to sign-in. Each call is cached per request, so the page
 * asking the same costs nothing more. The pages still decide not found and unavailable.
 */
export async function loadShell(
  page: { organizationId: string | null } | 'account',
): Promise<AppSidebarProps & { title: string }> {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const [me, all] = await Promise.all([
    getCurrentUser(apiBaseUrl, cookieHeader),
    getOrganizations(apiBaseUrl, cookieHeader),
  ]);
  if (me.state === 'signed-out') redirect('/sign-in');
  const organizations = all.state === 'ok' ? all.organizations : [];
  const organizationId =
    page === 'account'
      ? (rememberedOrganization(
          organizations,
          (await cookies()).get(LAST_ORGANIZATION_COOKIE)?.value,
        )?.id ?? null)
      : page.organizationId;
  const current = organizationId
    ? await getOrganization(apiBaseUrl, cookieHeader, organizationId)
    : null;
  const viewed =
    current?.state === 'ok'
      ? {
          organization: {
            id: current.organization.id,
            name: current.organization.name,
            plan: current.organization.plan,
          },
          permissions: current.permissions,
        }
      : null;
  // Guests' requests waiting for an answer, for the badge on Bookings (staff who answer them).
  const requests =
    viewed && viewed.permissions.includes('bookings:manage')
      ? await getRequests(apiBaseUrl, cookieHeader, viewed.organization.id)
      : null;
  return {
    user: me.state === 'signed-in' ? me.user : { name: 'Your account', email: '' },
    organizations,
    current: viewed,
    waitingRequests: requests?.state === 'ok' ? requests.bookings.length : null,
    title: page === 'account' ? 'Account' : (viewed?.organization.name ?? 'Organization'),
  };
}
