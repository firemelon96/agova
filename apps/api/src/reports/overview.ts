import type { PrismaClient } from '@agova/db';
import {
  bookingStatusSchema,
  OVERVIEW_LIST_MAX,
  UPCOMING_DAYS,
  type BookingStatus,
  type OverviewReport,
  type ReportPeriod,
} from '@agova/validation';
import { roomsSold } from '../bookings/bookings';
import { startOfLocalDay, toLocal } from '../departures/local-time';

// Basic dashboard reporting (ADR-0016). Every figure is computed on request from PostgreSQL and
// scoped to one organization; nothing is stored or cached.

export interface ReportOrganization {
  id: string;
  timezone: string;
  currency: string;
}

const PERIOD_DAYS: Record<ReportPeriod, number> = { '7d': 7, '30d': 30, '90d': 90 };

/** A calendar date `days` later (negative for earlier). */
function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/**
 * The period's local dates and instants: from the start of the first local day to `now`.
 * "Last 30 days" is today and the 29 days before it, in the organization's timezone.
 */
export function reportWindow(period: ReportPeriod, timezone: string, now: Date) {
  const to = toLocal(now, timezone).date;
  const from = addDays(to, 1 - PERIOD_DAYS[period]);
  const until = addDays(to, UPCOMING_DAYS - 1);
  return {
    from,
    to,
    until,
    gte: startOfLocalDay(from, timezone),
    /** End of the upcoming window: the start of the day after `until`. */
    upcomingLt: startOfLocalDay(addDays(until, 1), timezone),
  };
}

interface PopularRow {
  serviceId: string;
  name: string;
  bookings: bigint;
}
interface UpcomingRow {
  bookings: bigint;
  guests: bigint | null;
}
interface ServiceRevenueRow {
  serviceId: string;
  net: bigint;
}
interface DepartureGuestsRow {
  departureId: string;
  guests: bigint;
}

export async function overviewReport(
  db: PrismaClient,
  organization: ReportOrganization,
  period: ReportPeriod,
  { withRevenue, now = new Date() }: { withRevenue: boolean; now?: Date },
): Promise<OverviewReport> {
  const organizationId = organization.id;
  const w = reportWindow(period, organization.timezone, now);
  const made = { organizationId, createdAt: { gte: w.gte, lte: now } };
  // ADR-0016 decision 1: money that changed hands in the period, voided entries left out.
  const money = {
    organizationId,
    status: 'SUCCEEDED' as const,
    voidedAt: null,
    receivedAt: { gte: w.gte, lte: now },
  };

  const [
    byStatusRows,
    requestsToAnswer,
    depositsDue,
    upcomingRows,
    popularRows,
    departures,
    recent,
    moneyRows,
    serviceRevenueRows,
  ] = await Promise.all([
    db.booking.groupBy({ by: ['status'], where: made, _count: { _all: true } }),
    // The same rule as the requests list on the Bookings page (listRequests).
    db.booking.count({
      where: {
        organizationId,
        isRequest: true,
        status: 'PENDING',
        approvedAt: null,
        holdExpiresAt: { gt: now },
      },
    }),
    db.booking.count({
      where: {
        organizationId,
        status: 'PENDING',
        holdExpiresAt: { gt: now },
        NOT: { isRequest: true, approvedAt: null },
      },
    }),
    // By departure, rental pick-up, or a stay's check-in time on its first day (ADR-0022).
    db.$queryRaw<UpcomingRow[]>`
      SELECT count(*) AS bookings, sum(b.adults + b.children + b.infants) AS guests
      FROM booking b
        LEFT JOIN departure d ON d.id = b."departureId" AND d."organizationId" = b."organizationId"
      WHERE b."organizationId" = ${organizationId}::uuid AND b.status = 'CONFIRMED'
        AND (
          (d.status = 'SCHEDULED' AND d."startsAt" >= ${now} AND d."startsAt" < ${w.upcomingLt})
          OR (b."rentalStartsAt" < ${w.upcomingLt}
            AND b."rentalStartsAt" + make_interval(mins => COALESCE(b."checkInMinute", 0))
              >= ${now})
        )`,
    db.$queryRaw<PopularRow[]>`
      SELECT s.id AS "serviceId", s.name, count(*) AS bookings
      FROM booking b
        LEFT JOIN departure d ON d.id = b."departureId" AND d."organizationId" = b."organizationId"
        JOIN service s ON s.id = COALESCE(d."serviceId", b."rentalServiceId")
          AND s."organizationId" = b."organizationId"
      WHERE b."organizationId" = ${organizationId}::uuid
        AND b."createdAt" >= ${w.gte} AND b."createdAt" <= ${now}
        AND b.status NOT IN ('CANCELLED', 'EXPIRED')
      GROUP BY s.id, s.name
      ORDER BY bookings DESC, s.name ASC, s.id ASC
      LIMIT ${OVERVIEW_LIST_MAX}`,
    db.departure.findMany({
      where: {
        organizationId,
        status: 'SCHEDULED',
        startsAt: { gte: now, lt: w.upcomingLt },
        bookings: { some: { status: { in: ['PENDING', 'CONFIRMED'] } } },
      },
      select: {
        id: true,
        serviceId: true,
        startsAt: true,
        periodName: true,
        isPrivate: true,
        capacity: true,
        seatsTaken: true,
        service: { select: { name: true, kind: true } },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: OVERVIEW_LIST_MAX,
    }),
    db.booking.findMany({
      // Every type: tours, transfers, rentals (ADR-0021 task 8) and stays (ADR-0022).
      where: { organizationId },
      select: {
        id: true,
        reference: true,
        guestName: true,
        source: true,
        status: true,
        createdAt: true,
        serviceName: true,
        adults: true,
        children: true,
        infants: true,
        isPrivate: true,
        totalAmount: true,
        departure: {
          select: { startsAt: true, periodName: true, service: { select: { kind: true } } },
        },
        rentalStartsAt: true,
        rentalEndsAt: true,
        rentalUnitCount: true,
        rentalPeriodUnit: true,
        priceLines: true,
        rentalService: { select: { kind: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: OVERVIEW_LIST_MAX,
    }),
    withRevenue
      ? db.payment.groupBy({ by: ['kind'], where: money, _sum: { amount: true } })
      : Promise.resolve([]),
    withRevenue
      ? db.$queryRaw<ServiceRevenueRow[]>`
          SELECT COALESCE(d."serviceId", b."rentalServiceId") AS "serviceId",
            sum(CASE WHEN p.kind = 'REFUND' THEN -p.amount ELSE p.amount END) AS net
          FROM payment p
            JOIN booking b ON b.id = p."bookingId" AND b."organizationId" = p."organizationId"
            LEFT JOIN departure d ON d.id = b."departureId"
              AND d."organizationId" = b."organizationId"
          WHERE p."organizationId" = ${organizationId}::uuid
            AND p.status = 'SUCCEEDED' AND p."voidedAt" IS NULL
            AND p."receivedAt" >= ${w.gte} AND p."receivedAt" <= ${now}
          GROUP BY 1`
      : Promise.resolve([] as ServiceRevenueRow[]),
  ]);

  // Guests on each listed departure: everyone on its pending and confirmed bookings.
  const guestRows = departures.length
    ? await db.$queryRaw<DepartureGuestsRow[]>`
        SELECT "departureId", sum(adults + children + infants) AS guests
        FROM booking
        WHERE "organizationId" = ${organizationId}::uuid
          AND "departureId" = ANY(${departures.map((d) => d.id)}::uuid[])
          AND status IN ('PENDING', 'CONFIRMED')
        GROUP BY "departureId"`
    : [];
  const guestsOn = new Map(guestRows.map((r) => [r.departureId, Number(r.guests)]));

  const byStatus = Object.fromEntries(bookingStatusSchema.options.map((s) => [s, 0])) as Record<
    BookingStatus,
    number
  >;
  let bookingsMade = 0;
  for (const row of byStatusRows) {
    byStatus[row.status] = row._count._all;
    bookingsMade += row._count._all;
  }

  const revenueOf = new Map(serviceRevenueRows.map((r) => [r.serviceId, Number(r.net)]));
  const local = (at: Date) => toLocal(at, organization.timezone);

  const report: OverviewReport = {
    period: { preset: period, from: w.from, to: w.to, timezone: organization.timezone },
    currency: organization.currency,
    bookingsMade,
    byStatus,
    pending: { requestsToAnswer, depositsDue },
    upcoming: {
      until: w.until,
      bookings: Number(upcomingRows[0]?.bookings ?? 0),
      guests: Number(upcomingRows[0]?.guests ?? 0),
    },
    popularServices: popularRows.map((r) => ({
      serviceId: r.serviceId,
      name: r.name,
      bookings: Number(r.bookings),
      ...(withRevenue ? { revenueAmount: revenueOf.get(r.serviceId) ?? 0 } : {}),
    })),
    nextDepartures: departures.map((d) => ({
      departureId: d.id,
      serviceId: d.serviceId,
      serviceName: d.service.name,
      serviceKind: d.service.kind,
      startsAt: d.startsAt.toISOString(),
      localDate: local(d.startsAt).date,
      localTime: local(d.startsAt).time,
      periodName: d.periodName,
      isPrivate: d.isPrivate,
      guests: guestsOn.get(d.id) ?? 0,
      capacity: d.capacity,
      seatsLeft: d.isPrivate ? 0 : Math.max(0, d.capacity - d.seatsTaken),
    })),
    recentBookings: recent.map((b) => {
      const startsAt = b.departure?.startsAt ?? b.rentalStartsAt;
      if (!startsAt) throw new Error('A booking with neither a departure nor a rental period');
      const back = b.rentalEndsAt ? local(b.rentalEndsAt) : null;
      const isStay = b.rentalPeriodUnit === 'NIGHT';
      return {
        id: b.id,
        reference: b.reference,
        guestName: b.guestName,
        source: b.source,
        status: b.status,
        createdAt: b.createdAt.toISOString(),
        serviceName: b.serviceName,
        serviceKind: b.departure?.service.kind ?? b.rentalService?.kind ?? ('RENTAL' as const),
        startsAt: startsAt.toISOString(),
        localDate: local(startsAt).date,
        localTime: local(startsAt).time,
        periodName: b.departure?.periodName ?? null,
        adults: b.adults,
        children: b.children,
        infants: b.infants,
        isPrivate: b.isPrivate,
        totalAmount: b.totalAmount,
        rental:
          back && b.rentalUnitCount !== null && !isStay
            ? { count: b.rentalUnitCount, returnDate: back.date, returnTime: back.time }
            : null,
        stay:
          back && b.rentalUnitCount !== null && isStay
            ? {
                rooms: roomsSold(b.priceLines, b.rentalUnitCount),
                checkIn: local(startsAt).date,
                checkOut: back.date,
              }
            : null,
      };
    }),
  };

  if (withRevenue) {
    const sum = (kind: 'PAYMENT' | 'REFUND') =>
      moneyRows.find((r) => r.kind === kind)?._sum.amount ?? 0;
    const receivedAmount = sum('PAYMENT');
    const refundedAmount = sum('REFUND');
    report.revenue = { receivedAmount, refundedAmount, netAmount: receivedAmount - refundedAmount };
  }
  return report;
}
