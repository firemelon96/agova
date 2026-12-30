import { organizationIdSchema, type Service, type ServiceStatus } from '@agova/validation';
import { Search } from 'lucide-react';
import { headers } from 'next/headers';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { ServiceTypeBadge } from '@/components/service-type-badge';
import { TypeTabs } from '@/components/type-tabs';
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
  checkInOutLabel,
  filterServices,
  guestsLabel,
  isFiltered,
  openingHoursLabel,
  parseServiceListQuery,
  rentalPriceLabel,
  rentedByLabel,
  periodsLabel,
  priceColumn,
  roomsLabel,
  runsOnColumn,
  serviceListHref,
  shownTab,
  tabHref,
  tripsThroughLabel,
  type ServiceListFilters,
  type TypeTab,
} from '@/lib/service-list';
import { groupByType } from '@/lib/service-types';
import {
  bookingModesLabel,
  confirmationModeLabel,
  formatMoney,
  formatTourDuration,
  getServices,
  serviceRoom,
  serviceRoomLabel,
  serviceStatusLabel,
  serviceTypeLabel,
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
 * The organization's services (ADR-0004), as the "Services" and "Services by type" boards' table:
 * type tabs for the types the business has, search, each tab's filters and pages, each in the
 * address (`?type=&q=&tour=&who=&booking=&by=&status=&page=`). Every member sees them; owners and
 * admins change them.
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
  const asked = parseServiceListQuery(await searchParams);
  const page = asked.page;
  const all = services.state === 'ok' ? services.services : [];
  const tripsThrough = services.state === 'ok' ? services.tripsThrough : {};
  // Tabs only for the types the business has; one type, no tabs (owner decision, 2026-12-22).
  const groups = groupByType(all);
  const filters: ServiceListFilters = { ...asked.filters, type: shownTab(asked.filters.type, all) };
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
        description={
          filters.type === 'rentals'
            ? 'Rentals: items guests take and bring back. A draft stays hidden until you publish it.'
            : filters.type === 'accommodation'
              ? 'Accommodation: rooms, cottages and houses by the night. A draft stays hidden until you publish it.'
              : 'Everything guests can book, by type. A draft stays hidden until you publish it.'
        }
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
            ? 'No services yet. Create your first tour, transfer, rental or accommodation.'
            : 'No services yet. Owners and admins add them.'}
        </Notice>
      ) : (
        <>
          {groups.length > 1 && (
            <TypeTabs
              label="Service type"
              tabs={[
                {
                  key: 'all',
                  label: 'All',
                  href: tabHref(base, filters, 'all'),
                  current: filters.type === 'all',
                  count: all.length,
                },
                ...groups.map(({ type, services: ofType }) => ({
                  key: type.slug,
                  label: type.plural,
                  href: tabHref(base, filters, type.slug as TypeTab),
                  current: filters.type === type.slug,
                  kind: type.kind,
                  count: ofType.length,
                })),
              ]}
            />
          )}
          <div className="flex flex-wrap items-end gap-3">
            <form
              method="get"
              action={base}
              role="search"
              className="grid w-full gap-1.5 sm:w-auto sm:min-w-64 sm:flex-1"
            >
              <Label htmlFor="services-search">Search</Label>
              {filters.type !== 'all' && <input type="hidden" name="type" value={filters.type} />}
              {filters.type === 'tours' && filters.tour !== 'all' && (
                <input type="hidden" name="tour" value={filters.tour} />
              )}
              {(filters.type === 'tours' || filters.type === 'transfers') &&
                filters.who !== 'all' && <input type="hidden" name="who" value={filters.who} />}
              {(filters.type === 'tours' || filters.type === 'transfers') &&
                filters.booking !== 'all' && (
                  <input type="hidden" name="booking" value={filters.booking} />
                )}
              {filters.type === 'rentals' && filters.by !== 'all' && (
                <input type="hidden" name="by" value={filters.by} />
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
                <Link
                  href={serviceListHref(base, { ...NO_SERVICE_FILTERS, type: filters.type })}
                  scroll={false}
                >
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
                  {filters.type === 'all' ? (
                    <TableRow>
                      <TableHead>Service</TableHead>
                      <TableHead className="hidden md:table-cell">Type</TableHead>
                      <TableHead className="hidden lg:table-cell">When or where</TableHead>
                      <TableHead className="hidden md:table-cell">From</TableHead>
                      <TableHead className="w-28">Status</TableHead>
                      <TableHead className="w-12">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  ) : filters.type === 'rentals' ? (
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="hidden md:table-cell">You have</TableHead>
                      <TableHead className="hidden lg:table-cell">Rented by</TableHead>
                      <TableHead className="hidden md:table-cell">Price</TableHead>
                      <TableHead className="hidden xl:table-cell">Pick-up and return</TableHead>
                      <TableHead className="w-28">Status</TableHead>
                      <TableHead className="w-12">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  ) : filters.type === 'accommodation' ? (
                    <TableRow>
                      <TableHead>Room or house</TableHead>
                      <TableHead className="hidden md:table-cell">You have</TableHead>
                      <TableHead className="hidden lg:table-cell">Guests</TableHead>
                      <TableHead className="hidden md:table-cell">Price</TableHead>
                      <TableHead className="hidden xl:table-cell">Check-in and check-out</TableHead>
                      <TableHead className="w-28">Status</TableHead>
                      <TableHead className="w-12">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  ) : filters.type === 'transfers' ? (
                    <TableRow>
                      <TableHead>Service</TableHead>
                      <TableHead className="hidden lg:table-cell">Trips</TableHead>
                      <TableHead className="hidden xl:table-cell">How guests travel</TableHead>
                      <TableHead className="hidden md:table-cell">Price</TableHead>
                      <TableHead className="hidden xl:table-cell">Deposit</TableHead>
                      <TableHead className="hidden md:table-cell">Booking</TableHead>
                      <TableHead className="w-28">Status</TableHead>
                      <TableHead className="w-12">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  ) : (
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
                  )}
                </TableHeader>
                <TableBody>
                  {rows.map((service) => {
                    const props = {
                      service,
                      currency,
                      href: `${base}/${service.id}`,
                      tripsThrough: tripsThrough[service.id],
                      actions: (
                        <ServiceRowActions
                          organizationId={current.organization.id}
                          service={service}
                          slug={current.organization.slug}
                          canManage={canManage}
                        />
                      ),
                    };
                    return filters.type === 'all' ? (
                      <AllRow key={service.id} {...props} />
                    ) : filters.type === 'rentals' ? (
                      <RentalRow key={service.id} {...props} />
                    ) : filters.type === 'accommodation' ? (
                      <AccommodationRow key={service.id} {...props} />
                    ) : (
                      <ServiceRow key={service.id} {...props} />
                    );
                  })}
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
interface RowProps {
  service: Service;
  currency: string;
  href: string;
  /** A transfer's last scheduled trip (local date), if any. */
  tripsThrough: string | undefined;
  actions: ReactNode;
}

/** What a service's first column says under its name. */
function serviceLine(service: Service): string {
  if (service.accommodation) {
    return `${roomsLabel(service.accommodation)} · ${guestsLabel(service.accommodation)}`;
  }
  if (service.rental) {
    const { itemCount } = service.rental;
    return `${itemCount} ${itemCount === 1 ? 'item' : 'items'} · ${rentedByLabel(service.rental).toLowerCase()}`;
  }
  return `${serviceTypeLabel(service)} · ${formatTourDuration(service)} · ${service.defaultCapacity} seats`;
}

/** "When or where" on the All tab: a tour's start times, a transfer's trips, a room's times. */
function whenColumn(service: Service, tripsThrough: string | undefined): string {
  if (service.accommodation) return checkInOutLabel(service.accommodation);
  if (service.rental) return `${service.rental.place}, ${openingHoursLabel(service.rental)}`;
  return service.kind === 'TRANSFER' ? tripsThroughLabel(tripsThrough) : periodsLabel(service);
}

/** One service on the All tab: name, type, when, price from and status (Services by type board). */
function AllRow({ service, currency, href, tripsThrough, actions }: RowProps) {
  const price = priceColumn(service, currency);
  const priceText = price ? `${price.amount} ${price.unit}` : 'No price yet';
  return (
    <TableRow data-testid="services-row">
      <TableCell className="align-top whitespace-normal">
        <Link
          href={href}
          className="font-medium break-words hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {service.name}
        </Link>
        <span className="block text-xs text-muted-foreground">{serviceLine(service)}</span>
        <span className="mt-1 block md:hidden">
          <ServiceTypeBadge kind={service.kind} />
        </span>
        <span className="mt-1 block text-xs text-muted-foreground lg:hidden">
          {whenColumn(service, tripsThrough)}
          <span className="md:hidden"> · {priceText}</span>
        </span>
      </TableCell>
      <TableCell className="hidden align-top md:table-cell">
        <ServiceTypeBadge kind={service.kind} />
      </TableCell>
      <TableCell className="hidden align-top whitespace-normal lg:table-cell">
        {whenColumn(service, tripsThrough)}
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
      <TableCell className="align-top">
        <Badge variant={STATUS_VARIANTS[service.status]}>
          {serviceStatusLabel(service.status)}
        </Badge>
      </TableCell>
      <TableCell className="py-1 pr-2 text-right align-top">{actions}</TableCell>
    </TableRow>
  );
}

/** One rental on the Rentals tab (ServicesRentals board). */
function RentalRow({ service, currency, href, actions }: RowProps) {
  const rental = service.rental;
  if (!rental) return null;
  const price = rentalPriceLabel(rental, currency);
  const pickup = `${rental.place} · ${openingHoursLabel(rental)}`;
  return (
    <TableRow data-testid="services-row">
      <TableCell className="align-top whitespace-normal">
        <Link
          href={href}
          className="font-medium break-words hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {service.name}
        </Link>
        <span className="block text-xs text-muted-foreground md:hidden">
          {rental.itemCount} {rental.itemCount === 1 ? 'item' : 'items'} · {price}
        </span>
        <span className="block text-xs text-muted-foreground lg:hidden">
          {rentedByLabel(rental)}
        </span>
        <span className="block text-xs break-words text-muted-foreground xl:hidden">{pickup}</span>
      </TableCell>
      <TableCell className="hidden align-top tabular-nums md:table-cell">
        {rental.itemCount}
      </TableCell>
      <TableCell className="hidden align-top lg:table-cell">{rentedByLabel(rental)}</TableCell>
      <TableCell className="hidden align-top whitespace-normal tabular-nums md:table-cell">
        {price}
      </TableCell>
      <TableCell className="hidden align-top whitespace-normal xl:table-cell">{pickup}</TableCell>
      <TableCell className="align-top">
        <Badge variant={STATUS_VARIANTS[service.status]}>
          {serviceStatusLabel(service.status)}
        </Badge>
      </TableCell>
      <TableCell className="py-1 pr-2 text-right align-top">{actions}</TableCell>
    </TableRow>
  );
}

/** One room type or house on the Accommodation tab, in the Rentals tab's layout. */
function AccommodationRow({ service, currency, href, actions }: RowProps) {
  const a = service.accommodation;
  if (!a) return null;
  const price = `${formatMoney(a.nightlyPrice, currency)} / night`;
  const seasons =
    a.seasons.length === 0
      ? null
      : `${a.seasons.length} season ${a.seasons.length === 1 ? 'price' : 'prices'}`;
  return (
    <TableRow data-testid="services-row">
      <TableCell className="align-top whitespace-normal">
        <Link
          href={href}
          className="font-medium break-words hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {service.name}
        </Link>
        <span className="block text-xs break-words text-muted-foreground">{a.place}</span>
        <span className="block text-xs text-muted-foreground md:hidden">
          {roomsLabel(a)} · {price}
        </span>
        <span className="block text-xs text-muted-foreground lg:hidden">{guestsLabel(a)}</span>
        <span className="block text-xs text-muted-foreground xl:hidden">{checkInOutLabel(a)}</span>
      </TableCell>
      <TableCell className="hidden align-top md:table-cell">{roomsLabel(a)}</TableCell>
      <TableCell className="hidden align-top lg:table-cell">{guestsLabel(a)}</TableCell>
      <TableCell className="hidden align-top whitespace-normal md:table-cell">
        <span className="block tabular-nums">{price}</span>
        {seasons && <span className="block text-xs text-muted-foreground">{seasons}</span>}
      </TableCell>
      <TableCell className="hidden align-top whitespace-normal xl:table-cell">
        {checkInOutLabel(a)}
      </TableCell>
      <TableCell className="align-top">
        <Badge variant={STATUS_VARIANTS[service.status]}>
          {serviceStatusLabel(service.status)}
        </Badge>
      </TableCell>
      <TableCell className="py-1 pr-2 text-right align-top">{actions}</TableCell>
    </TableRow>
  );
}

/** One service on a type's tab: a tour's columns, or a transfer's (Services by type board). */
function ServiceRow({ service, currency, href, tripsThrough, actions }: RowProps) {
  const transfer = service.kind === 'TRANSFER';
  const who = bookingModesLabel(service);
  const schedule = transfer ? tripsThroughLabel(tripsThrough) : periodsLabel(service);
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
        <span className="block text-xs text-muted-foreground">{serviceLine(service)}</span>
        {transfer && service.routeFrom && service.routeTo && (
          <span className="block text-xs text-muted-foreground">
            {service.routeFrom} to {service.routeTo}
          </span>
        )}
        <span className="mt-1 block text-xs text-muted-foreground lg:hidden">
          {schedule}
          {!transfer && ` · ${runsOnColumn(service.operatingWeekdays)}`}
        </span>
        <span className="block text-xs text-muted-foreground xl:hidden">
          {who} · Deposit {deposit}
          <span className="md:hidden">
            {' · '}
            {price ? `${price.amount} ${price.unit}` : 'No price yet'}
          </span>
        </span>
        <span className="mt-2 block md:hidden">{booking}</span>
      </TableCell>
      <TableCell className="hidden align-top whitespace-normal lg:table-cell">
        <span className="block">{schedule}</span>
        {!transfer && (
          <span className="block text-xs text-muted-foreground">
            {runsOnColumn(service.operatingWeekdays)}
          </span>
        )}
      </TableCell>
      <TableCell className="hidden align-top whitespace-normal xl:table-cell">{who}</TableCell>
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
      </TableCell>
      <TableCell className="py-1 pr-2 text-right align-top">{actions}</TableCell>
    </TableRow>
  );
}
