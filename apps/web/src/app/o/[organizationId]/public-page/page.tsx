import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { TextLink } from '@/components/text-link';
import { getOrganization } from '@/lib/organizations';
import { getOrganizationProfile } from '@/lib/profile';
import { getServerEnv } from '../../../../env';
import { PublicPageLink } from '../public-page-link';
import { WebsitePlanCard } from '../website-request';
import { PublicPageForm } from '../website/public-page-form';

export const metadata = { title: 'Booking page · Kumpas' };

interface Props {
  params: Promise<{ organizationId: string }>;
}

/**
 * The "Booking page" section, for businesses on "Booking page and widget" (owner decision,
 * 2026-12-15; ADR-0017): the business details the booking page, the widget and guests' emails
 * use, the page's link, where the Book buttons are, and a way to ask for a website. On the
 * Website plan these details are a tab of the Website page, so this address leads there; it also
 * keeps the old "Public page" links working. Every member reads it; the owner and admins edit.
 */
export default async function BookingPage({ params }: Props) {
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
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Booking page</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </main>
    );
  }

  const { organization } = current;
  const canManage = current.permissions.includes('settings:manage');
  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      <PageHeader
        title="Booking page"
        description="Your booking page, your Book buttons, and the business details guests see on them and in their emails."
      />

      <section aria-labelledby="booking-page-link-heading" className="grid gap-2">
        <h2 id="booking-page-link-heading" className="text-base font-semibold">
          Your booking page
        </h2>
        {organization.slug ? (
          <div className="text-sm">
            <PublicPageLink slug={organization.slug} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Your business has no public address yet. Ask the Kumpas team to set one.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          To let guests book from your own website, copy a trip&apos;s Book button: open{' '}
          <TextLink href={`/o/${organization.id}/services`}>Services</TextLink>, choose a published
          trip, then Book button and link.
        </p>
      </section>

      <section aria-labelledby="business-details-heading" className="grid gap-4">
        <div className="grid gap-1">
          <h2 id="business-details-heading" className="text-base font-semibold">
            Business details
          </h2>
          <p className="text-sm text-muted-foreground">
            What guests see about your business on your booking page and in their booking emails.
            Leave a field empty to leave it out.
          </p>
        </div>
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
      </section>

      <WebsitePlanCard
        organizationId={organization.id}
        contactEmail={env.CONTACT_EMAIL}
        business={{ id: organization.id, name: organization.name }}
        canRequest={canManage}
      />
    </main>
  );
}
