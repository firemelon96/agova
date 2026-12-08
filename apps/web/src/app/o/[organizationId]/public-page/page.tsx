import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { getOrganization, getOrganizations } from '@/lib/organizations';
import { getOrganizationProfile } from '@/lib/profile';
import { getServerEnv } from '../../../../env';
import { PublicPageLink } from '../public-page-link';
import { PublicPageForm } from './public-page-form';

export const metadata = { title: 'Public page · AGOVA' };

interface PublicPageSettingsProps {
  params: Promise<{ organizationId: string }>;
}

/**
 * What guests see about the business on its public page (owner decision, 2026-12-08;
 * ADR-0012): the owner and admins edit it (`settings:manage`), staff can read it.
 */
export default async function PublicPageSettings({ params }: PublicPageSettingsProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, all, profile] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getOrganizations(apiBaseUrl, cookieHeader),
    getOrganizationProfile(apiBaseUrl, cookieHeader, organizationId),
  ]);

  if (current.state === 'signed-out' || profile.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || profile.state === 'not-found') notFound();

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {current.state === 'unavailable' ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Public page</h1>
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
            current="public-page"
          />
          <section className="grid gap-2">
            <h2 className="text-lg font-semibold">Public page</h2>
            <p className="text-sm text-muted-foreground">
              What guests see about your business when they book. Leave a field empty to leave it
              out.
            </p>
            {current.organization.slug && (
              <div className="text-sm">
                <PublicPageLink slug={current.organization.slug} />
              </div>
            )}
          </section>
          {profile.state === 'unavailable' ? (
            <Notice tone="error">
              We could not load the public page settings right now. Please try again shortly.
            </Notice>
          ) : (
            <PublicPageForm
              organizationId={current.organization.id}
              name={profile.name}
              profile={profile.profile}
              canEdit={current.permissions.includes('settings:manage')}
              canRename={current.role === 'OWNER'}
            />
          )}
        </>
      )}
    </main>
  );
}
