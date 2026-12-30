import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getServerEnv } from '@/env';
import { getRequests } from '@/lib/bookings';
import { getCurrentUser } from '@/lib/current-user';
import { LAST_ORGANIZATION_COOKIE, rememberedOrganization } from '@/lib/last-organization';
import { getOrganization, getOrganizations } from '@/lib/organizations';
import { publicPageLive } from '@/lib/public-page-status';
import { getServices } from '@/lib/services';
import { isResizable } from '@/lib/photos';
import { requestItems } from '@/lib/waiting-requests';
import { getWebsite } from '@/lib/website';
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
          role: current.role,
          permissions: current.permissions,
        }
      : null;
  const slug = current?.state === 'ok' ? current.organization.slug : null;
  // Guests' requests waiting for an answer, for the badge on Bookings and the top bar's bell,
  // which lists them (staff who answer them). The website and services, which every member may read, say whether
  // the public page takes bookings yet.
  const [requests, website, services] = viewed
    ? await Promise.all([
        viewed.permissions.includes('bookings:manage')
          ? getRequests(apiBaseUrl, cookieHeader, viewed.organization.id)
          : null,
        slug ? getWebsite(apiBaseUrl, cookieHeader, viewed.organization.id) : null,
        slug ? getServices(apiBaseUrl, cookieHeader, viewed.organization.id) : null,
      ])
    : [null, null, null];
  return {
    user: me.state === 'signed-in' ? me.user : { name: 'Your account', email: '' },
    organizations,
    current: viewed,
    waitingRequests: requests?.state === 'ok' ? requests.bookings.length : null,
    // The requests themselves, for the top bar's bell; null for members who don't answer them.
    requestList:
      requests === null || current?.state !== 'ok'
        ? null
        : requests.state === 'ok'
          ? {
              state: 'ok',
              items: requestItems(requests.bookings, current.organization.timezone),
              truncated: requests.truncated,
            }
          : { state: 'unavailable' },
    publicPage: slug
      ? {
          slug,
          live: publicPageLive(
            website?.state === 'ok' ? website.live : null,
            services?.state === 'ok'
              ? // Guests can't book accommodation online yet (ADR-0022).
                services.services.filter((s) => s.kind !== 'ACCOMMODATION').map((s) => s.status)
              : null,
          ),
        }
      : null,
    logo:
      website?.state === 'ok' && website.liveLogo
        ? {
            ...website.liveLogo,
            resizable: isResizable(website.liveLogo.url, getServerEnv().MEDIA_PUBLIC_URL),
          }
        : null,
    title: page === 'account' ? 'Account' : (viewed?.organization.name ?? 'Organization'),
  };
}
