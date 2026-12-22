import type { Departure } from '@agova/validation';
import Link from 'next/link';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { departureState, formatLocalDate, type DepartureState } from '@/lib/departures';

/** The trips shown on a transfer's page; the rest are in Departures. */
export const TRANSFER_TRIPS_SHOWN = 10;

/** A trip's state, worded for a vehicle: a private trip is the whole vehicle (ADR-0020). */
export function tripState(trip: Departure): DepartureState {
  const state = departureState(trip);
  return trip.status === 'SCHEDULED' && trip.isPrivate
    ? { ...state, label: 'Whole vehicle', title: 'Booked as the whole vehicle' }
    : state;
}

/**
 * A transfer's coming trips (TransferService board): guests book only the trips staff schedule
 * (ADR-0020 decision 3). `trips` are scheduled ones from today, earliest first.
 */
export function TransferTrips({
  trips,
  departuresHref,
  scheduleHref,
}: {
  trips: Departure[] | null;
  departuresHref: string;
  /** Null for members who cannot schedule, and for an archived transfer. */
  scheduleHref: string | null;
}) {
  const shown = trips?.slice(0, TRANSFER_TRIPS_SHOWN) ?? [];
  const last = trips?.at(-1);
  return (
    <section
      aria-labelledby="transfer-trips"
      className="grid min-w-0 overflow-hidden rounded-xl border bg-card text-card-foreground"
    >
      <div className="flex flex-wrap items-end justify-between gap-3 p-4 sm:p-6 sm:pb-4">
        <div className="grid gap-1">
          <h2 id="transfer-trips" className="text-base font-semibold">
            Trips
          </h2>
          <p className="text-sm text-muted-foreground">
            Guests can book only the trips you schedule.
            {last && ` Scheduled through ${formatLocalDate(last.localDate)}.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={departuresHref}>All in Departures</Link>
          </Button>
          {scheduleHref && (
            <Button asChild size="sm">
              <Link href={scheduleHref}>Schedule trips</Link>
            </Button>
          )}
        </div>
      </div>
      {trips === null ? (
        <div className="px-4 pb-4 sm:px-6 sm:pb-6">
          <Notice tone="error">
            We could not load the trips right now. Please try again shortly.
          </Notice>
        </div>
      ) : shown.length === 0 ? (
        <p className="border-t px-4 py-6 text-sm text-muted-foreground sm:px-6">
          No trips scheduled yet.
          {scheduleHref && ' Choose Schedule trips to add dates and times.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table
            className="w-full min-w-[36rem] border-collapse text-sm"
            data-testid="transfer-trips"
          >
            <thead>
              <tr className="border-y text-left text-xs text-muted-foreground">
                <th scope="col" className="w-48 px-4 py-2.5 font-medium sm:px-6">
                  Leaves
                </th>
                <th scope="col" className="w-44 px-4 py-2.5 font-medium">
                  Status
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Seats
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((trip) => {
                const state = tripState(trip);
                const share = trip.capacity === 0 ? 0 : (trip.seatsTaken / trip.capacity) * 100;
                return (
                  <tr key={trip.id ?? trip.startsAt} className="border-b last:border-b-0">
                    <td className="px-4 py-3 sm:px-6">
                      <span className="block font-medium">{formatLocalDate(trip.localDate)}</span>
                      <span className="block font-mono text-xs text-muted-foreground">
                        {trip.localTime}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={state.variant} title={state.title}>
                        {state.label}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex max-w-80 items-center gap-2.5">
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <span
                            className={
                              trip.seatsLeft === 0
                                ? 'block h-full bg-amber-500'
                                : 'block h-full bg-primary'
                            }
                            style={{ width: `${Math.min(100, share)}%` }}
                          />
                        </span>
                        <span className="whitespace-nowrap tabular-nums">
                          {trip.seatsTaken} of {trip.capacity}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
