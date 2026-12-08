import { organizationIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { TextLink } from '@/components/text-link';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getOrganization, getOrganizations, roleLabel } from '@/lib/organizations';
import { gatewayOwnerNotice, getGateway } from '@/lib/payments';
import { getServerEnv } from '../../../env';
import { LeaveOrganization } from './leave-organization';
import { PublicPageLink } from './public-page-link';

export const metadata = { title: 'Organization · AGOVA' };

interface OrganizationPageProps {
  params: Promise<{ organizationId: string }>;
}

/**
 * An organization's home (ADR-0012). The organization is in the address; the API checks the
 * signed-in user's membership on every request, so another organization's id shows 404.
 */
export default async function OrganizationPage({ params }: OrganizationPageProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  // Only a well-formed id reaches the API URL (no dot segments or other path tricks).
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, all] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getOrganizations(apiBaseUrl, cookieHeader),
  ]);

  if (current.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found') notFound();
  // The owner only (`gateway:manage`): is PayMongo still someone else's account (ADR-0005)?
  const gateway =
    current.state === 'ok' && current.permissions.includes('gateway:manage')
      ? await getGateway(apiBaseUrl, cookieHeader, organizationId)
      : null;
  const ownerNotice = gateway?.state === 'ok' ? gatewayOwnerNotice(gateway) : null;

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {current.state === 'unavailable' ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Organization</h1>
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
            current="overview"
          />
          {ownerNotice && (
            <Notice tone="info">
              {ownerNotice}{' '}
              <TextLink href={`/o/${current.organization.id}/payments`}>Open Payments</TextLink>
            </Notice>
          )}
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Overview</h2>
              </CardTitle>
              <CardDescription>
                <TextLink href={`/o/${current.organization.id}/bookings`}>See bookings</TextLink> ·{' '}
                <TextLink href={`/o/${current.organization.id}/services`}>See services</TextLink>
              </CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">Your role</dt>
                  <dd>
                    <Badge data-testid="organization-role" variant="info">
                      {roleLabel(current.role)}
                    </Badge>
                  </dd>
                </div>
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">Timezone</dt>
                  <dd data-testid="organization-timezone" className="font-medium">
                    {current.organization.timezone}
                  </dd>
                </div>
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">Currency</dt>
                  <dd data-testid="organization-currency" className="font-medium">
                    {current.organization.currency}
                  </dd>
                </div>
                <div className="grid gap-1 sm:col-span-2">
                  <dt className="text-xs font-medium text-muted-foreground">Public booking page</dt>
                  <dd data-testid="organization-public-page">
                    {current.organization.slug ? (
                      <PublicPageLink slug={current.organization.slug} />
                    ) : (
                      <span className="text-muted-foreground">
                        Not available. Ask AGOVA to turn your booking page back on.
                      </span>
                    )}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>
          {current.role !== 'OWNER' && (
            <LeaveOrganization
              organizationId={current.organization.id}
              organizationName={current.organization.name}
              membershipId={current.membershipId}
            />
          )}
          <p className="text-sm">
            <TextLink href="/account">Back to your account</TextLink>
          </p>
        </>
      )}
    </main>
  );
}
