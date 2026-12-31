import { organizationIdSchema, type Service, type ServiceStatus } from '@agova/validation';
import { Search, Star } from 'lucide-react';
import { headers } from 'next/headers';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getOrganization } from '@/lib/organizations';
import { pageCount, pageRange } from '@/lib/pagination';
import {
  NO_SERVICE_FILTERS,
  SERVICES_PAGE_SIZE,
  filterServices,
  isFiltered,
  parseServiceListQuery,
  periodsLabel,
  priceColumn,
  runsOnColumn,
  serviceListHref,
} from '@/lib/service-list';
import {
  bookingModesLabel,
  confirmationModeLabel,
  formatTourDuration,
  getServices,
  serviceRoom,
  serviceRoomLabel,
  serviceStatusLabel,
  tourTypeLabel,
} from '@/lib/services';
import { getServerEnv } from '../../../../env';
import { NewServiceDrawer } from './new-service-drawer';
import { ServiceRowActions } from './service-row-actions';
import { ServiceFilters } from './service-filters';
import { PageMain } from '@/components/page-main';

export const metadata = { title: 'Services · Kumpas' };

interface ServicesPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const STATUS_VARIANTS: Record<ServiceStatus, 'success' | 'outline' | 'warning'> = {
  PUBLISHED: 'success',
  DRAFT: 'outline',
  ARCHIVED: 'warning',
};

/**
 * The organization's services (ADR-0004), as the "Services" board's table: search, filters and
 * pages, each in the address (`?q=&type=&who=&booking=&status=&page=`). Every member sees them;
 * owners and admins change them.
 */
export default async function ServicesPage({ params, searchParams }: ServicesPageProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, services] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getServices(apiBaseUrl, cookieHeader, organizationId),
  ]);

  if (current.state === 'signed-out' || services.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || services.state === 'not-found') notFound();

  if (current.state === 'unavailable') {
    return (
      <PageMain>
        <h1 className="text-2xl font-semibold tracking-tight">Services</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </PageMain>
    );
  }

  const canManage = current.permissions.includes('services:manage');
  const { currency } = current.organization;
  const base = `/o/${current.organization.id}/services`;
  const { filters, page } = parseServiceListQuery(await searchParams);
  const all = services.state === 'ok' ? services.services : [];
  const shown = filterServices(all, filters);
  const count = pageCount(shown.length, SERVICES_PAGE_SIZE);
  // A page past the last, after a filter changed: the last page.
  if (page > count) redirect(serviceListHref(base, filters, count));
  const rows = shown.slice((page - 1) * SERVICES_PAGE_SIZE, page * SERVICES_PAGE_SIZE);
  const filtered = isFiltered(filters);
  const room = services.state === 'ok' ? serviceRoom(all, services.serviceLimit) : null;

  return (
    <PageMain>
      <PageHeader
        title="Services"
        description="The tours and activities guests can book. A draft stays hidden until you publish it."
        actions={
          canManage && (
            <NewServiceDrawer
              organizationId={current.organization.id}
              currency={currency}
              plan={current.organization.plan}
              full={room?.full ?? false}
            />
          )
        }
      />
      {room && canManage && (
        <p className="text-sm text-muted-foreground" data-testid="service-room">
          {serviceRoomLabel(room)} (drafts and published; archived ones do not count)
        </p>
      )}
      {room?.full && canManage && (
        <div id="service-limit">
          <Notice tone="info">
            You have reached your limit of {room.limit} {room.limit === 1 ? 'service' : 'services'}.
            Archive one to add another, or ask the Kumpas team for more.
          </Notice>
        </div>
      )}
      {services.state === 'unavailable' ? (
        <Notice tone="error">
          We could not load the services right now. Please try again shortly.
        </Notice>
      ) : all.length === 0 ? (
        <Notice tone="info">
          {canManage
            ? 'No services yet. Create your first tour or activity.'
            : 'No services yet. Owners and admins add them.'}
        </Notice>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <form
              method="get"
              action={base}
              role="search"
              className="grid w-full gap-1.5 sm:w-auto sm:min-w-64 sm:flex-1"
            >
              <Label htmlFor="services-search">Search</Label>
              {filters.type !== 'all' && <input type="hidden" name="type" value={filters.type} />}
              {filters.who !== 'all' && <input type="hidden" name="who" value={filters.who} />}
              {filters.booking !== 'all' && (
                <input type="hidden" name="booking" value={filters.booking} />
              )}
              {filters.status !== 'all' && (
                <input type="hidden" name="status" value={filters.status} />
              )}
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id="services-search"
                  name="q"
                  type="search"
                  defaultValue={filters.q}
                  maxLength={100}
                  placeholder="Service name"
                  className="pl-8"
                />
              </div>
            </form>
            <ServiceFilters base={base} filters={filters} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <p aria-live="polite" data-testid="services-count">
              {pageRange(page, SERVICES_PAGE_SIZE, shown.length)}{' '}
              {shown.length === 1 ? 'service' : 'services'}
            </p>
            {filtered && (
              <Button asChild variant="outline" size="sm">
                <Link href={serviceListHref(base, NO_SERVICE_FILTERS)} scroll={false}>
                  Clear filters
                </Link>
              </Button>
            )}
          </div>

          {rows.length === 0 ? (
            <Notice tone="info">No services match these filters.</Notice>
          ) : (
            <div className="overflow-hidden rounded-lg border bg-card">
              <Table data-testid="services-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Service</TableHead>
                    <TableHead className="hidden lg:table-cell">Departures</TableHead>
                    <TableHead className="hidden xl:table-cell">Who can book</TableHead>
                    <TableHead className="hidden md:table-cell">Price</TableHead>
                    <TableHead className="hidden xl:table-cell">Deposit</TableHead>
                    <TableHead className="hidden md:table-cell">Booking</TableHead>
                    <TableHead className="w-28">Status</TableHead>
                    <TableHead className="w-12">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((service) => (
                    <ServiceRow
                      key={service.id}
                      service={service}
                      currency={currency}
                      href={`${base}/${service.id}`}
                      actions={
                        <ServiceRowActions
                          organizationId={current.organization.id}
                          service={service}
                          slug={current.organization.slug}
                          canManage={canManage}
                        />
                      }
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <Pager
            page={page}
            count={count}
            label="Services pages"
            href={(p) => serviceListHref(base, filters, p)}
          />
        </>
      )}
    </PageMain>
  );
}

/** One service in the table. Smaller screens show the hidden columns under its name. */
function ServiceRow({
  service,
  currency,
  href,
  actions,
}: {
  service: Service;
  currency: string;
  href: string;
  actions: ReactNode;
}) {
  const price = priceColumn(service, currency);
  const deposit = service.depositPercent === null ? 'None' : `${service.depositPercent}%`;
  const booking = (
    <Badge variant={service.confirmationMode === 'INSTANT' ? 'success' : 'warning'}>
      {confirmationModeLabel(service.confirmationMode)}
    </Badge>
  );
  return (
    <TableRow data-testid="services-row">
      <TableCell className="align-top whitespace-normal">
        <Link
          href={href}
          className="font-medium break-words hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {service.name}
        </Link>
        <span className="block text-xs text-muted-foreground">
          {tourTypeLabel(service.tourType)} · {formatTourDuration(service)} ·{' '}
          {service.defaultCapacity} seats
        </span>
        <span className="mt-1 block text-xs text-muted-foreground lg:hidden">
          {periodsLabel(service)} · {runsOnColumn(service.operatingWeekdays)}
        </span>
        <span className="block text-xs text-muted-foreground xl:hidden">
          {bookingModesLabel(service)} · Deposit {deposit}
          <span className="md:hidden">
            {' · '}
            {price ? `${price.amount} ${price.unit}` : 'No price yet'}
          </span>
        </span>
        <span className="mt-2 block md:hidden">{booking}</span>
      </TableCell>
      <TableCell className="hidden align-top whitespace-normal lg:table-cell">
        <span className="block">{periodsLabel(service)}</span>
        <span className="block text-xs text-muted-foreground">
          {runsOnColumn(service.operatingWeekdays)}
        </span>
      </TableCell>
      <TableCell className="hidden align-top whitespace-normal xl:table-cell">
        {bookingModesLabel(service)}
      </TableCell>
      <TableCell className="hidden align-top md:table-cell">
        {price ? (
          <>
            <span className="block tabular-nums">{price.amount}</span>
            <span className="block text-xs text-muted-foreground">{price.unit}</span>
          </>
        ) : (
          <span className="text-muted-foreground">No price yet</span>
        )}
      </TableCell>
      <TableCell className="hidden align-top tabular-nums xl:table-cell">{deposit}</TableCell>
      <TableCell className="hidden align-top md:table-cell">{booking}</TableCell>
      <TableCell className="align-top">
        <Badge variant={STATUS_VARIANTS[service.status]}>
          {serviceStatusLabel(service.status)}
        </Badge>
        {service.featured && (
          <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <Star aria-hidden="true" className="size-3" />
            Featured
          </span>
        )}
      </TableCell>
      <TableCell className="py-1 pr-2 text-right align-top">{actions}</TableCell>
    </TableRow>
  );
}
