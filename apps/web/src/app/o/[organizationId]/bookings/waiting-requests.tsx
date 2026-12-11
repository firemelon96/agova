import Link from 'next/link';
import { Notice } from '@/components/notice';
import { formatInstant, getRequests, partyLabel } from '@/lib/bookings';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';

interface WaitingRequestsProps {
  apiBaseUrl: string;
  cookieHeader: string | null;
  organization: { id: string; timezone: string };
}

/**
 * Guests' requests waiting for an answer (ADR-0004 decision 3), above the bookings, the one to
 * answer soonest first. Nothing when there are none.
 */
export async function WaitingRequests({
  apiBaseUrl,
  cookieHeader,
  organization,
}: WaitingRequestsProps) {
  const result = await getRequests(apiBaseUrl, cookieHeader, organization.id);
  if (result.state !== 'ok') {
    return result.state === 'unavailable' ? (
      <Notice tone="error">We could not load booking requests right now.</Notice>
    ) : null;
  }
  const { bookings, truncated } = result;
  if (bookings.length === 0) return null;
  return (
    <section
      aria-labelledby="requests-heading"
      className="grid gap-3 rounded-lg border border-warning/40 bg-warning-subtle p-4"
      data-testid="waiting-requests"
    >
      <h2 id="requests-heading" className="font-semibold">
        {bookings.length} booking {bookings.length === 1 ? 'request' : 'requests'} waiting for your
        answer{truncated ? ' (showing the first)' : ''}
      </h2>
      <ul className="grid divide-y rounded-md border bg-card">
        {bookings.map((b) => (
          <li key={b.id}>
            <Link
              href={`/o/${organization.id}/bookings/${b.id}`}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-3 hover:bg-muted/50"
            >
              <span className="grid gap-0.5">
                <span className="font-medium break-words">{b.guest.name}</span>
                <span className="text-sm text-muted-foreground break-words">
                  {b.departure.serviceName}, {formatLocalDate(b.departure.localDate)} at{' '}
                  {departureTimeLabel(b.departure)} · {partyLabel(b)}
                </span>
              </span>
              {b.holdExpiresAt && (
                <span className="text-sm text-warning-text">
                  Answer by {formatInstant(b.holdExpiresAt, organization.timezone)}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
