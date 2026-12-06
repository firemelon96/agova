import { organizationIdSchema, type ServiceStatus } from '@agova/validation';
import { Plus } from 'lucide-react';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getOrganization, getOrganizations } from '@/lib/organizations';
import { formatDuration, formatMoney, getServices, serviceStatusLabel } from '@/lib/services';
import { getServerEnv } from '../../../../env';

export const metadata = { title: 'Services · AGOVA' };

interface ServicesPageProps {
  params: Promise<{ organizationId: string }>;
}

const STATUS_VARIANTS: Record<ServiceStatus, 'success' | 'outline' | 'warning'> = {
  PUBLISHED: 'success',
  DRAFT: 'outline',
  ARCHIVED: 'warning',
};

const STATUS_ORDER: Record<ServiceStatus, number> = { PUBLISHED: 0, DRAFT: 1, ARCHIVED: 2 };

/** The organization's services (ADR-0004). Every member sees them; owners and admins change them. */
export default async function ServicesPage({ params }: ServicesPageProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, all, services] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getOrganizations(apiBaseUrl, cookieHeader),
    getServices(apiBaseUrl, cookieHeader, organizationId),
  ]);

  if (current.state === 'signed-out' || services.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || services.state === 'not-found') notFound();

  if (current.state === 'unavailable') {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Services</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </main>
    );
  }

  const canManage = current.permissions.includes('services:manage');
  const base = `/o/${current.organization.id}/services`;
  const sorted =
    services.state === 'ok'
      ? [...services.services].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status])
      : [];

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      <OrganizationHeader
        organization={current.organization}
        organizations={all.state === 'ok' ? all.organizations : []}
        permissions={current.permissions}
        current="services"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Services</h2>
        {canManage && (
          <Button asChild>
            <Link href={`${base}/new`}>
              <Plus aria-hidden /> New service
            </Link>
          </Button>
        )}
      </div>
      {services.state === 'unavailable' ? (
        <Notice tone="error">
          We could not load the services right now. Please try again shortly.
        </Notice>
      ) : sorted.length === 0 ? (
        <Notice tone="info">
          {canManage
            ? 'No services yet. Create your first tour or activity.'
            : 'No services yet. Owners and admins add them.'}
        </Notice>
      ) : (
        <ul className="grid gap-3" data-testid="services-list">
          {sorted.map((service) => (
            <li key={service.id}>
              <Link
                href={`${base}/${service.id}`}
                className="grid gap-2 rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none sm:grid-cols-[1fr_auto] sm:items-center"
              >
                <span className="grid gap-1">
                  <span className="font-medium break-words">{service.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {formatMoney(service.adultPrice, current.organization.currency)} per adult ·{' '}
                    {formatDuration(service.durationMinutes)} · {service.defaultCapacity} seats
                  </span>
                </span>
                <Badge variant={STATUS_VARIANTS[service.status]}>
                  {serviceStatusLabel(service.status)}
                </Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
