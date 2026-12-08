import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { getOrganization, getOrganizations } from '@/lib/organizations';
import { getGateway } from '@/lib/payments';
import { getServerEnv } from '../../../../env';
import { PaymentsSettings } from './payments-settings';

export const metadata = { title: 'Payments · AGOVA' };

interface PaymentsPageProps {
  params: Promise<{ organizationId: string }>;
}

/** Online payments settings, for the owner only (ADR-0005 part 7, `gateway:manage`). */
export default async function PaymentsPage({ params }: PaymentsPageProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, all, gateway] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getOrganizations(apiBaseUrl, cookieHeader),
    getGateway(apiBaseUrl, cookieHeader, organizationId),
  ]);

  if (current.state === 'signed-out' || gateway.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || gateway.state === 'not-found') notFound();

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {current.state === 'unavailable' ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Payments</h1>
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
            current="payments"
          />
          {gateway.state === 'forbidden' ? (
            <Notice tone="info">
              Only the owner of an organization can set up online payments.
            </Notice>
          ) : gateway.state === 'unavailable' ? (
            <Notice tone="error">
              We could not load the payment settings right now. Please try again shortly.
            </Notice>
          ) : !gateway.available ? (
            <Notice tone="info">
              Online payments are not set up on this AGOVA server yet. Guests pay on the day.
            </Notice>
          ) : (
            <PaymentsSettings
              organizationId={current.organization.id}
              timezone={current.organization.timezone}
              gateway={gateway.gateway}
              testKeysAllowed={gateway.testKeysAllowed}
              connectedByYou={gateway.connectedByYou}
            />
          )}
        </>
      )}
    </main>
  );
}
