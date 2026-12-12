import {
  overviewReportSchema,
  reportPeriodSchema,
  type BookingStatus,
  type OverviewReport,
  type ReportPeriod,
} from '@agova/validation';
import { getJson } from './organizations';

// The Overview's basic reporting (ADR-0016). The API works out every figure; these read its
// answer and put it in words.

export type OverviewReportResult =
  | { state: 'ok'; report: OverviewReport }
  | { state: 'forbidden' }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

/** The Overview report for a period. Revenue comes only for owners and admins (`revenue:view`). */
export async function getOverviewReport(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  period: ReportPeriod,
  fetchImpl: typeof fetch = fetch,
): Promise<OverviewReportResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/reports/overview?period=${period}`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 403) return { state: 'forbidden' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = overviewReportSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', report: parsed.data } : { state: 'unavailable' };
}

/** `?period=` from the address; anything else is the default, the last 30 days. */
export function periodFromQuery(value: string | string[] | undefined): ReportPeriod {
  const parsed = reportPeriodSchema.safeParse(value);
  return parsed.success ? parsed.data : '30d';
}

export const PERIOD_LABELS: Record<ReportPeriod, string> = {
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
};

/** How a booking status looks on the Overview: its badge and the fill of its bar. */
export const STATUS_TONES: Record<
  BookingStatus,
  { badge: 'success' | 'warning' | 'danger' | 'secondary'; bar: string }
> = {
  CONFIRMED: { badge: 'success', bar: 'bg-success' },
  COMPLETED: { badge: 'secondary', bar: 'bg-muted-foreground/60' },
  PENDING: { badge: 'warning', bar: 'bg-warning' },
  CANCELLED: { badge: 'danger', bar: 'bg-destructive' },
  EXPIRED: { badge: 'secondary', bar: 'bg-muted-foreground/40' },
  NO_SHOW: { badge: 'secondary', bar: 'bg-muted-foreground/40' },
};

const STATUS_ORDER: BookingStatus[] = [
  'CONFIRMED',
  'COMPLETED',
  'PENDING',
  'CANCELLED',
  'EXPIRED',
  'NO_SHOW',
];

/**
 * The period's bookings by status, in a fixed order, each with its share of the bookings made
 * (0 to 100). Statuses with no bookings are left out.
 */
export function statusBreakdown(
  report: Pick<OverviewReport, 'byStatus' | 'bookingsMade'>,
): { status: BookingStatus; count: number; percent: number }[] {
  return STATUS_ORDER.map((status) => ({
    status,
    count: report.byStatus[status] ?? 0,
  }))
    .filter((row) => row.count > 0)
    .map((row) => ({
      ...row,
      percent: report.bookingsMade === 0 ? 0 : (row.count / report.bookingsMade) * 100,
    }));
}

/** "just now", "10 min ago", "3 h ago", "2 days ago"; null past a week (show the date instead). */
export function timeAgo(iso: string, now: Date = new Date()): string | null {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return days === 1 ? 'yesterday' : `${days} days ago`;
  return null;
}

/** "3 requests to answer · 2 deposits due", or "Nothing waiting". */
export function pendingLabel(pending: OverviewReport['pending']): string {
  const parts = [
    ...(pending.requestsToAnswer > 0
      ? [
          `${pending.requestsToAnswer} ${pending.requestsToAnswer === 1 ? 'request' : 'requests'} to answer`,
        ]
      : []),
    ...(pending.depositsDue > 0
      ? [`${pending.depositsDue} ${pending.depositsDue === 1 ? 'deposit' : 'deposits'} due`]
      : []),
  ];
  return parts.length > 0 ? parts.join(' · ') : 'Nothing waiting';
}
