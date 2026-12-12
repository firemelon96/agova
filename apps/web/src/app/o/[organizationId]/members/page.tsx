import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { getMembers, getOrganization } from '@/lib/organizations';
import { getServerEnv } from '../../../../env';
import { MembersPanel } from './members-panel';

export const metadata = { title: 'Members · Kumpas' };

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
  const [current, members] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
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
          <PageHeader
            title="Members"
            description="The people who use Kumpas for your business, and what each one can do."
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
