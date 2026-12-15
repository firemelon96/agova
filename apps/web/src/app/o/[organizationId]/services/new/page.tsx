import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { TextLink } from '@/components/text-link';
import { Card, CardContent } from '@/components/ui/card';
import { getOrganization } from '@/lib/organizations';
import { getServerEnv } from '../../../../../env';
import { ServiceForm } from '../service-form';

export const metadata = { title: 'New service · Kumpas' };

interface NewServicePageProps {
  params: Promise<{ organizationId: string }>;
}

/** Creates a draft service, for owners and admins (ADR-0004). */
export default async function NewServicePage({ params }: NewServicePageProps) {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current] = await Promise.all([getOrganization(apiBaseUrl, cookieHeader, organizationId)]);

  if (current.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found') notFound();

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {current.state === 'unavailable' ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">New service</h1>
          <Notice tone="error">
            We could not load this organization right now. Please try again shortly.
          </Notice>
        </>
      ) : (
        <>
          <PageHeader
            title="New service"
            description="It starts as a draft. Add fees and publish it on the next page."
          />
          {current.permissions.includes('services:manage') ? (
            <Card>
              <CardContent>
                <ServiceForm
                  organizationId={current.organization.id}
                  currency={current.organization.currency}
                  plan={current.organization.plan}
                />
              </CardContent>
            </Card>
          ) : (
            <Notice tone="info">Only owners and admins can create services.</Notice>
          )}
          <p className="text-sm">
            <TextLink href={`/o/${current.organization.id}/services`}>Back to services</TextLink>
          </p>
        </>
      )}
    </main>
  );
}
