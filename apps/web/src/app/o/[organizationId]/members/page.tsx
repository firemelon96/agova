import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { getMembers, getOrganization, getOrganizations } from '@/lib/organizations';
import { getServerEnv } from '../../../../env';
import { MembersPanel } from './members-panel';

export const metadata = { title: 'Members · AGOVA' };

interface MembersPageProps {
  params: Promise<{ organizationId: string }>;
}

/** The organization's members, for owners and admins (ADR-0012). */
export default async function MembersPage({ params }: MembersPageProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, all, members] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getOrganizations(apiBaseUrl, cookieHeader),
    getMembers(apiBaseUrl, cookieHeader, organizationId),
  ]);

  if (current.state === 'signed-out' || members.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || members.state === 'not-found') notFound();

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {current.state === 'unavailable' ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
          <Notice tone="error">
            We could not load this organization right now. Please try again shortly.
          </Notice>
        </>
      ) : (
        <>
          <OrganizationHeader
            organization={current.organization}
            organizations={all.state === 'ok' ? all.organizations : []}
            permissions={current.permissions}
            current="members"
          />
          {members.state === 'forbidden' ? (
            <Notice tone="info">
              Only owners and admins can see the members of an organization.
            </Notice>
          ) : members.state === 'unavailable' ? (
            <Notice tone="error">
              We could not load the members right now. Please try again shortly.
            </Notice>
          ) : (
            <MembersPanel
              organizationId={current.organization.id}
              organizationName={current.organization.name}
              members={members.members}
              canAddMembers={current.permissions.includes('staff:manage')}
              canAddAdmins={current.permissions.includes('admins:manage')}
            />
          )}
        </>
      )}
    </main>
  );
}
