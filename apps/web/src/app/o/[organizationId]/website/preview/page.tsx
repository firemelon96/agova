import { organizationIdSchema } from '@agova/validation';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { CoastSite } from '@/app/b/[slug]/coast-site';
import { Notice } from '@/components/notice';
import { getOrganization } from '@/lib/organizations';
import { getPublicCatalog } from '@/lib/public';
import { getWebsite } from '@/lib/website';
import { getServerEnv } from '../../../../../env';
import { PageMain } from '@/components/page-main';

export const metadata: Metadata = {
  title: 'Website preview · Kumpas',
  robots: { index: false, follow: false },
};

interface Props {
  params: Promise<{ organizationId: string }>;
}

/**
 * The website's saved draft, drawn as guests would see it once published (ADR-0017 step 4).
 * Every member may look; trips are the live ones.
 */
export default async function WebsitePreviewPage({ params }: Props) {
  const requestHeaders = await headers();
  const cookieHeader = requestHeaders.get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, website] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getWebsite(apiBaseUrl, cookieHeader, organizationId),
  ]);
  if (current.state === 'signed-out' || website.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || website.state === 'not-found') notFound();

  const back = `/o/${organizationId}/website`;
  const unavailable = (message: string) => (
    <PageMain className="gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Website preview</h1>
      <Notice tone="error">{message}</Notice>
      <Link href={back} className="text-sm underline underline-offset-4">
        Back to Website
      </Link>
    </PageMain>
  );
  if (current.state !== 'ok' || website.state !== 'ok') {
    return unavailable('We could not load your website right now. Please try again shortly.');
  }
  const { slug } = current.organization;
  if (!slug) {
    return unavailable(
      'Your business has no public address yet, so there is nothing to preview. Ask the Kumpas team to set one.',
    );
  }
  const catalog = await getPublicCatalog(apiBaseUrl, requestHeaders.get('x-forwarded-for'), slug);
  if (catalog.state !== 'ok') {
    return unavailable('We could not load your trips right now. Please try again shortly.');
  }

  const banner = (
    <div
      role="status"
      className="border-b border-info/30 bg-info-subtle text-info-text"
      data-testid="website-preview-banner"
    >
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm sm:px-6">
        <p>
          <span className="font-medium">Preview of your saved draft.</span>{' '}
          {website.live
            ? website.unpublishedChanges
              ? 'Guests see the last published version until you publish again.'
              : 'This is what guests see now.'
            : 'Guests cannot see it until you publish.'}
        </p>
        <Link href={back} className="font-medium underline underline-offset-4">
          Back to Website
        </Link>
      </div>
    </div>
  );

  return (
    <CoastSite
      slug={slug}
      content={website.draft}
      images={website.draftImages}
      catalog={catalog}
      mediaOrigin={getServerEnv().MEDIA_PUBLIC_URL}
      banner={banner}
    />
  );
}
