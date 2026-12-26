import type { PrismaClient } from '@agova/db';
import type {
  OrganizationPlan,
  PlatformOverview,
  PlatformGatewayState,
  ReportPeriod,
} from '@agova/validation';

/**
 * The Kumpas dashboard's figures (ADR-0019), across every business. Only for platform
 * operators: the route mounts requireOperator first. Counts and totals only: nothing read here
 * may name a guest (no guest name, email, phone or notes is selected).
 *
 * The period is the last 7, 30 or 90 days up to now, as instants, since businesses may be in
 * different timezones.
 */
const PERIOD_DAYS: Record<ReportPeriod, number> = { '7d': 7, '30d': 30, '90d': 90 };

export function platformWindow(period: ReportPeriod, now: Date): { since: Date; until: Date } {
  return { since: new Date(now.getTime() - PERIOD_DAYS[period] * 86_400_000), until: now };
}

export async function platformOverview(
  db: PrismaClient,
  period: ReportPeriod,
  { now = new Date() }: { now?: Date } = {},
): Promise<PlatformOverview> {
  const { since, until } = platformWindow(period, now);
  const made = { createdAt: { gte: since, lte: until } };
  // As on the business Overview (ADR-0016): money that changed hands in the period, voided
  // entries left out; refunds subtract.
  const money = {
    status: 'SUCCEEDED' as const,
    voidedAt: null,
    receivedAt: { gte: since, lte: until },
  };

  const [
    organizations,
    services,
    bookingsInPeriod,
    lastBookings,
    bookedOnline,
    bySource,
    guests,
    moneyRows,
  ] = await Promise.all([
    db.organization.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        plan: true,
        serviceLimit: true,
        createdAt: true,
        gateway: { select: { mode: true } },
        site: { select: { live: true } },
        memberships: {
          where: { role: 'OWNER' },
          select: { user: { select: { email: true, emailVerified: true } } },
        },
        _count: { select: { memberships: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }),
    // What counts against the limit: drafts and published (ADR-0012 service limit).
    db.service.groupBy({
      by: ['organizationId', 'status'],
      where: { status: { not: 'ARCHIVED' } },
      _count: { _all: true },
    }),
    db.booking.groupBy({ by: ['organizationId'], where: made, _count: { _all: true } }),
    db.booking.groupBy({ by: ['organizationId'], _max: { createdAt: true } }),
    // Businesses with an online booking that went through, at any time (setup, decision 8).
    db.booking.groupBy({
      by: ['organizationId'],
      where: { source: 'ONLINE', status: { in: ['CONFIRMED', 'COMPLETED', 'NO_SHOW'] } },
    }),
    db.booking.groupBy({ by: ['source'], where: made, _count: { _all: true } }),
    db.booking.aggregate({
      where: { ...made, status: { notIn: ['CANCELLED', 'EXPIRED'] } },
      _sum: { adults: true, children: true, infants: true },
    }),
    db.payment.groupBy({ by: ['currency', 'kind'], where: money, _sum: { amount: true } }),
  ]);

  const servicesOf = new Map<string, number>();
  const withPublished = new Set<string>();
  for (const row of services) {
    servicesOf.set(row.organizationId, (servicesOf.get(row.organizationId) ?? 0) + row._count._all);
    if (row.status === 'PUBLISHED') withPublished.add(row.organizationId);
  }
  const withOnlineBooking = new Set(bookedOnline.map((r) => r.organizationId));
  const bookingsOf = new Map(bookingsInPeriod.map((r) => [r.organizationId, r._count._all]));
  const lastOf = new Map(lastBookings.map((r) => [r.organizationId, r._max.createdAt]));

  const byPlan: Record<OrganizationPlan, number> = { BOOKING_PAGE: 0, WEBSITE: 0 };
  for (const org of organizations) byPlan[org.plan] += 1;

  let bookingsOnline = 0;
  let bookingsMade = 0;
  for (const row of bySource) {
    bookingsMade += row._count._all;
    if (row.source === 'ONLINE') bookingsOnline += row._count._all;
  }

  const net = new Map<string, number>();
  for (const row of moneyRows) {
    const amount = row._sum.amount ?? 0;
    net.set(
      row.currency,
      (net.get(row.currency) ?? 0) + (row.kind === 'REFUND' ? -amount : amount),
    );
  }

  return {
    period: { preset: period, since: since.toISOString(), until: until.toISOString() },
    totals: {
      businesses: organizations.length,
      byPlan,
      newBusinesses: organizations.filter((o) => o.createdAt >= since && o.createdAt <= until)
        .length,
      members: organizations.reduce((n, o) => n + o._count.memberships, 0),
      bookingsMade,
      bookingsOnline,
      bookingsByStaff: bookingsMade - bookingsOnline,
      guestsBooked:
        (guests._sum.adults ?? 0) + (guests._sum.children ?? 0) + (guests._sum.infants ?? 0),
      depositsReceived: [...net]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, amount]) => ({ currency, amount })),
    },
    businesses: organizations.map((org) => {
      // Every organization has exactly one owner (database constraint, ADR-0012).
      const owner = org.memberships[0]?.user;
      const last = lastOf.get(org.id) ?? null;
      const gateway: PlatformGatewayState = org.gateway ? org.gateway.mode : 'NONE';
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        plan: org.plan,
        ownerEmail: owner?.email ?? '',
        members: org._count.memberships,
        services: servicesOf.get(org.id) ?? 0,
        serviceLimit: org.serviceLimit,
        bookingsMade: bookingsOf.get(org.id) ?? 0,
        lastBookingAt: last ? last.toISOString() : null,
        gateway,
        websitePublished: org.site?.live === true,
        setup: {
          ownerJoined: owner?.emailVerified === true,
          servicePublished: withPublished.has(org.id),
          onlineBooking: withOnlineBooking.has(org.id),
        },
        createdAt: org.createdAt.toISOString(),
      };
    }),
  };
}
