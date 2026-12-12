import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { getOrganization } from '@/lib/organizations';
import { getWebsite } from '@/lib/website';
import { getServerEnv } from '../../../../env';
import { WebsiteEditor } from './website-editor';

export const metadata = { title: 'Website · Kumpas' };

interface Props {
  params: Promise<{ organizationId: string }>;
}

/**
 * The business's website from a preset (ADR-0017): the owner and admins on the Website plan fill
 * it in, preview and publish it; everyone else reads it.
 */
export default async function WebsitePage({ params }: Props) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, website] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getWebsite(apiBaseUrl, cookieHeader, organizationId),
  ]);
  if (current.state === 'signed-out' || website.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || website.state === 'not-found') notFound();

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {current.state !== 'ok' || website.state !== 'ok' ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Website</h1>
          <Notice tone="error">
            We could not load your website right now. Please try again shortly.
          </Notice>
        </>
      ) : (
        <>
          <OrganizationHeader organization={current.organization} />
          <section className="grid gap-2">
            <h2 className="text-lg font-semibold">Website</h2>
            <p className="text-sm text-muted-foreground">
              A website for your business from a ready design: your story, your trips with their
              booking buttons, guest quotes and answers to common questions.
            </p>
          </section>
          <WebsiteEditor
            organizationId={current.organization.id}
            businessName={current.organization.name}
            initial={website}
            canManage={current.permissions.includes('settings:manage')}
          />
        </>
      )}
    </main>
  );
}
