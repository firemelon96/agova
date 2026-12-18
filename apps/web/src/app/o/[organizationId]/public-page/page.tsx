import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { getOrganization } from '@/lib/organizations';
import { getOrganizationProfile } from '@/lib/profile';
import { getServerEnv } from '../../../../env';
import { WebsitePlanCard } from '../website-request';
import { PublicPageForm } from '../website/public-page-form';
import { PageMain } from '@/components/page-main';

export const metadata = { title: 'Business details · Kumpas' };

interface Props {
  params: Promise<{ organizationId: string }>;
}

/**
 * The "Business details" section, for businesses on "Booking page and widget" (owner decisions,
 * 2026-12-15; ADR-0017): the details the booking page, the widget and guests' emails use, and a
 * way to ask for a website. The page's link is on the Overview, and each trip's Book button and
 * link on its service page. On the Website plan these details are a tab of the Website page, so
 * this address leads there; it also keeps the old "Public page" links working. Every member reads
 * it; the owner and admins edit.
 */
export default async function BusinessDetailsPage({ params }: Props) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const env = getServerEnv();
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, profile] = await Promise.all([
    getOrganization(env.API_INTERNAL_URL, cookieHeader, organizationId),
    getOrganizationProfile(env.API_INTERNAL_URL, cookieHeader, organizationId),
  ]);
  if (current.state === 'signed-out' || profile.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || profile.state === 'not-found') notFound();
  if (current.state === 'ok' && current.organization.plan === 'WEBSITE') {
    redirect(`/o/${organizationId}/website?tab=details`);
  }

  if (current.state !== 'ok') {
    return (
      <PageMain>
        <h1 className="text-2xl font-semibold tracking-tight">Business details</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </PageMain>
    );
  }

  const { organization } = current;
  const canManage = current.permissions.includes('settings:manage');
  // The Business details board narrows the page to 960 px, inside the usual main.
  return (
    <PageMain>
      <div className="mx-auto grid w-full max-w-[960px] gap-6">
        <PageHeader
          title="Business details"
          description="What guests see about your business on your booking page and in their booking emails. Leave a field empty to leave it out."
        />

        {profile.state === 'ok' ? (
          <PublicPageForm
            organizationId={organization.id}
            name={profile.name}
            profile={profile.profile}
            canEdit={canManage}
            canRename={current.role === 'OWNER'}
          />
        ) : (
          <Notice tone="error">
            We could not load your business details right now. Please try again shortly.
          </Notice>
        )}

        <WebsitePlanCard
          organizationId={organization.id}
          contactEmail={env.CONTACT_EMAIL}
          business={{ id: organization.id, name: organization.name }}
          canRequest={canManage}
        />
      </div>
    </PageMain>
  );
}
