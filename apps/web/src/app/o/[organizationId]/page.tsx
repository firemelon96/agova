import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { TextLink } from '@/components/text-link';
import { OrganizationSwitcher } from '@/components/organization-switcher';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getOrganization, getOrganizations, roleLabel } from '@/lib/organizations';
import { organizationIdSchema } from '@agova/validation';
import { getServerEnv } from '../../../env';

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

  return (
    <main className="mx-auto grid w-full max-w-2xl gap-6 px-4 py-10 sm:px-6">
      {current.state === 'unavailable' ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Organization</h1>
          <Notice tone="error">
            We could not load this organization right now. Please try again shortly.
          </Notice>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1
              data-testid="organization-name"
              className="text-2xl font-semibold tracking-tight break-words"
            >
              {current.organization.name}
            </h1>
            <OrganizationSwitcher
              current={current.organization}
              organizations={all.state === 'ok' ? all.organizations : []}
            />
          </div>
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Overview</h2>
              </CardTitle>
              <CardDescription>
                Bookings, services and members will appear here in later releases.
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
              </dl>
            </CardContent>
          </Card>
          <p className="text-sm">
            <TextLink href="/account">Back to your account</TextLink>
          </p>
        </>
      )}
    </main>
  );
}
