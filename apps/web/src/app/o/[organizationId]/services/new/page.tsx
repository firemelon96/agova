import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { TextLink } from '@/components/text-link';
import { Card, CardContent } from '@/components/ui/card';
import { getOrganization } from '@/lib/organizations';
import { getServerEnv } from '../../../../../env';
import { AccommodationForm } from '../accommodation-form';
import { RentalForm } from '../rental-form';
import { ServiceForm } from '../service-form';
import { PageMain } from '@/components/page-main';
import { SERVICE_TYPES } from '@/lib/service-types';

export const metadata = { title: 'New service · Kumpas' };

interface NewServicePageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * Creates a draft service, for owners and admins (ADR-0004). `?type=tours`, `transfers`,
 * `rentals` or `accommodation` chooses its kind, as the New service menu does; without one the form asks
 * between a tour and a transfer.
 */
export default async function NewServicePage({ params, searchParams }: NewServicePageProps) {
  const cookieHeader = (await headers()).get('cookie');
  const asked = (await searchParams)['type'];
  const type = SERVICE_TYPES.find((t) => t.slug === asked);
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current] = await Promise.all([getOrganization(apiBaseUrl, cookieHeader, organizationId)]);

  if (current.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found') notFound();

  return (
    <PageMain>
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
            title={type ? `New ${type.name.toLowerCase()}` : 'New service'}
            description={
              type?.kind === 'RENTAL'
                ? 'Items guests take and bring back. It starts as a draft.'
                : type?.kind === 'ACCOMMODATION'
                  ? 'Rooms or cottages booked by the night. It starts as a draft.'
                  : 'It starts as a draft. Add fees and publish it on the next page.'
            }
          />
          {current.permissions.includes('services:manage') ? (
            <Card>
              <CardContent>
                {type?.kind === 'RENTAL' ? (
                  <RentalForm
                    organizationId={current.organization.id}
                    currency={current.organization.currency}
                    plan={current.organization.plan}
                  />
                ) : type?.kind === 'ACCOMMODATION' ? (
                  <AccommodationForm
                    organizationId={current.organization.id}
                    currency={current.organization.currency}
                    plan={current.organization.plan}
                  />
                ) : (
                  <ServiceForm
                    organizationId={current.organization.id}
                    currency={current.organization.currency}
                    plan={current.organization.plan}
                    {...(type ? { kind: type.kind } : {})}
                  />
                )}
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
    </PageMain>
  );
}
