import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { getDomain, showsDomainTab } from '@/lib/domains';
import { getOrganization } from '@/lib/organizations';
import { getOrganizationProfile } from '@/lib/profile';
import { displayAddress } from '@/lib/public-page-status';
import { getServices } from '@/lib/services';
import { requestOrigin } from '@/lib/share-image';
import { getWebsite, parseWebsiteTab } from '@/lib/website';
import { getServerEnv } from '../../../../env';
import { WebsiteRequest } from '../website-request';
import { DomainSettings } from './domain-settings';
import { PublicPageForm } from './public-page-form';
import { WebsiteEditor } from './website-editor';
import { WebsiteTabs } from './website-tabs';
import { PageMain } from '@/components/page-main';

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
  const [current, website, profile, domain, services] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getWebsite(apiBaseUrl, cookieHeader, organizationId),
    getOrganizationProfile(apiBaseUrl, cookieHeader, organizationId),
    getDomain(apiBaseUrl, cookieHeader, organizationId),
    getServices(apiBaseUrl, cookieHeader, organizationId),
  ]);
  const states = [current.state, website.state, profile.state];
  if (states.includes('signed-out')) redirect('/sign-in');
  if (states.includes('not-found')) notFound();

  if (current.state !== 'ok') {
    return (
      <PageMain>
        <h1 className="text-2xl font-semibold tracking-tight">Website</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </PageMain>
    );
  }

  const canManage = current.permissions.includes('settings:manage');
  // Businesses without the Website plan open on their details: that tab is the one they can use.
  const onPlan = website.state === 'ok' && website.plan === 'WEBSITE';
  const withDomain = domain.state === 'ok' && showsDomainTab(domain, onPlan);
  const asked = parseWebsiteTab((await searchParams).tab);
  const initial =
    asked && (asked !== 'domain' || withDomain) ? asked : onPlan ? 'website' : 'details';
  const { slug, timezone } = current.organization;
  const origin = await requestOrigin();

  // The Website board narrows the page to 960 px, inside the usual main.
  return (
    <PageMain>
      <div className="mx-auto grid w-full max-w-[960px] gap-6">
        <PageHeader
          title="Website"
          description="Your business’s website, made from a ready design, and the details your booking pages show."
        />
        <WebsiteTabs
          initial={initial}
          website={
            <>
              {website.state === 'ok' ? (
                <WebsiteEditor
                  organizationId={current.organization.id}
                  businessName={current.organization.name}
                  initial={website}
                  trips={
                    services.state === 'ok'
                      ? services.services
                          .filter((service) => service.status === 'PUBLISHED')
                          .map(({ id, name }) => ({ id, name }))
                      : null
                  }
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
                Shown on your booking page, your website and guests’ booking emails. Leave a field
                empty to leave it out.
              </p>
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
          domain={
            withDomain ? (
              <DomainSettings
                organizationId={current.organization.id}
                initial={{ available: domain.available, domain: domain.domain }}
                timezone={timezone}
                kumpasAddress={slug && origin ? displayAddress(`${origin}/b/${slug}`) : null}
                canManage={canManage}
                onPlan={onPlan}
              />
            ) : null
          }
        />
      </div>
    </PageMain>
  );
}
