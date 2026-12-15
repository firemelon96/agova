import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { getOrganization } from '@/lib/organizations';
import { getOrganizationProfile } from '@/lib/profile';
import { getWebsite, parseWebsiteTab } from '@/lib/website';
import { getServerEnv } from '../../../../env';
import { PublicPageLink } from '../public-page-link';
import { WebsiteRequest } from '../website-request';
import { PublicPageForm } from './public-page-form';
import { WebsiteEditor } from './website-editor';
import { WebsiteTabs } from './website-tabs';

export const metadata = { title: 'Website · Kumpas' };

interface Props {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}

/**
 * The business's website (ADR-0017) and its business details, the former "Public page" settings
 * (owner decision, 2026-12-08; ADR-0012), which the website, the booking pages and guests' emails
 * all use. Every member reads both; the owner and admins change them.
 */
export default async function WebsitePage({ params, searchParams }: Props) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const env = getServerEnv();
  const apiBaseUrl = env.API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, website, profile] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getWebsite(apiBaseUrl, cookieHeader, organizationId),
    getOrganizationProfile(apiBaseUrl, cookieHeader, organizationId),
  ]);
  const states = [current.state, website.state, profile.state];
  if (states.includes('signed-out')) redirect('/sign-in');
  if (states.includes('not-found')) notFound();

  if (current.state !== 'ok') {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Website</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </main>
    );
  }

  const canManage = current.permissions.includes('settings:manage');
  // Businesses without the Website plan open on their details: that tab is the one they can use.
  const initial =
    parseWebsiteTab((await searchParams).tab) ??
    (website.state === 'ok' && website.plan === 'WEBSITE' ? 'website' : 'details');

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      <PageHeader
        title="Website"
        description="Your website, and the business details guests see on it, your booking pages and their emails."
      />
      <WebsiteTabs
        initial={initial}
        website={
          <>
            <p className="text-sm text-muted-foreground">
              A website for your business from a ready design: your story, your trips with their
              booking buttons, guest quotes and answers to common questions.
            </p>
            {website.state === 'ok' ? (
              <WebsiteEditor
                organizationId={current.organization.id}
                businessName={current.organization.name}
                initial={website}
                canManage={canManage}
                request={
                  <WebsiteRequest
                    contactEmail={env.CONTACT_EMAIL}
                    business={{ id: current.organization.id, name: current.organization.name }}
                    canRequest={canManage}
                  />
                }
              />
            ) : (
              <Notice tone="error">
                We could not load your website right now. Please try again shortly.
              </Notice>
            )}
          </>
        }
        details={
          <>
            <p className="text-sm text-muted-foreground">
              What guests see about your business on your website, your booking pages and their
              booking emails. Leave a field empty to leave it out.
            </p>
            {current.organization.slug && (
              <div className="text-sm">
                <PublicPageLink slug={current.organization.slug} />
              </div>
            )}
            {profile.state === 'ok' ? (
              <PublicPageForm
                organizationId={current.organization.id}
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
          </>
        }
      />
    </main>
  );
}
