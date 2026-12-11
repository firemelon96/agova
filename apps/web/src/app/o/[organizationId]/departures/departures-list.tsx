'use client';

import {
  departureCapacityFormSchema,
  type Departure,
  type DepartureCapacityFormOutput,
  type DepartureCapacityFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { MoreHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { API_NETWORK_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { departureTimeLabel, formatLocalDate, groupByDate } from '@/lib/departures';

interface DeparturesListProps {
  organizationId: string;
  departures: Departure[];
  /** Owners and admins change, cancel and delete departures (ADR-0004). */
  canManage: boolean;
  /** When the page was rendered, ISO: departures that started by then have no actions. */
  now: string;
}

type Pending = { kind: 'cancel' | 'delete' | 'seats'; departure: Departure } | null;

function describe(d: Departure): string {
  return `${d.serviceName} on ${formatLocalDate(d.localDate)} at ${departureTimeLabel(d)}`;
}

/** Departures grouped by local date, with seats left and, for managers, their actions. */
export function DeparturesList({
  organizationId,
  departures,
  canManage,
  now,
}: DeparturesListProps) {
  const router = useRouter();
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const base = `/api/v1/organizations/${encodeURIComponent(organizationId)}/departures` as const;

  function open(kind: NonNullable<Pending>['kind'], departure: Departure) {
    setError(null);
    setMessage(null);
    setPending({ kind, departure });
  }

  async function run(request: () => Promise<Response>, done: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await request();
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      setPending(null);
      setMessage(done);
      router.refresh();
    } catch {
      setError(API_NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6">
      {message && <Notice tone="success">{message}</Notice>}
      {groupByDate(departures).map((group) => (
        <section key={group.date} className="grid gap-2" aria-labelledby={`day-${group.date}`}>
          <h3 id={`day-${group.date}`} className="text-sm font-semibold">
            {formatLocalDate(group.date)}
          </h3>
          <ul className="grid gap-2">
            {group.departures.map((d) => {
              const upcoming = Date.parse(d.startsAt) > Date.parse(now);
              // An open date without a departure (ADR-0015): its seats can change, which creates it.
              const isOpen = d.id === null;
              const actionable = canManage && upcoming && d.status === 'SCHEDULED';
              return (
                <li
                  key={d.id ?? `${d.serviceId}@${d.startsAt}`}
                  data-testid="departure"
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-3"
                >
                  <span className="min-w-14 text-sm font-medium tabular-nums">
                    <span className="font-mono">{d.localTime}</span>
                    {d.periodName !== null && (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {d.periodName}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1 break-words">
                    <Link
                      href={`/o/${organizationId}/services/${d.serviceId}`}
                      className="font-medium hover:underline focus-visible:underline focus-visible:outline-none"
                    >
                      {d.serviceName}
                    </Link>
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    {/* ADR-0015: a date closed for the tour, or one not booked yet. */}
                    {d.dateClosed && d.status === 'SCHEDULED' && (
                      <Badge
                        variant="warning"
                        title="The date is closed, or the tour does not run that day: no new bookings"
                      >
                        Date closed
                      </Badge>
                    )}
                    {isOpen && (
                      <Badge
                        variant="outline"
                        title="Open for booking. The departure is created by its first booking"
                      >
                        No bookings yet
                      </Badge>
                    )}
                    {d.status === 'CANCELLED' ? (
                      <Badge variant="danger">Cancelled</Badge>
                    ) : d.isPrivate ? (
                      <Badge variant="info">Private</Badge>
                    ) : d.closedByPackage ? (
                      <Badge variant="info" title="A private package of this tour holds these days">
                        Closed: private package
                      </Badge>
                    ) : d.seatsLeft === 0 ? (
                      <Badge variant="warning">Full</Badge>
                    ) : (
                      <span className="text-muted-foreground tabular-nums">
                        {d.seatsLeft} of {d.capacity} seats left
                      </span>
                    )}
                    {actionable ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Actions for ${describe(d)}`}
                          >
                            <MoreHorizontal aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {!d.isPrivate && (
                            <DropdownMenuItem onSelect={() => open('seats', d)}>
                              Change seats
                            </DropdownMenuItem>
                          )}
                          {!isOpen && (
                            <>
                              <DropdownMenuItem onSelect={() => open('cancel', d)}>
                                Cancel departure
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => open('delete', d)}
                              >
                                Delete
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      canManage && <span className="size-9" aria-hidden="true" />
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <ConfirmDialog
        open={pending?.kind === 'cancel'}
        onOpenChange={(next) => !next && setPending(null)}
        title="Cancel this departure?"
        description={
          pending
            ? `${describe(pending.departure)}. It stays on the list as cancelled and can no longer be booked.`
            : ''
        }
        confirmLabel="Cancel departure"
        pending={busy}
        error={error}
        onConfirm={() =>
          pending &&
          void run(
            () => apiRequest(`${base}/${pending.departure.id}/cancel`, 'POST'),
            'Departure cancelled.',
          )
        }
      />
      <ConfirmDialog
        open={pending?.kind === 'delete'}
        onOpenChange={(next) => !next && setPending(null)}
        title="Delete this departure?"
        description={pending ? `${describe(pending.departure)}. Use this to remove a mistake.` : ''}
        confirmLabel="Delete"
        pending={busy}
        error={error}
        onConfirm={() =>
          pending &&
          void run(
            () => apiRequest(`${base}/${pending.departure.id}`, 'DELETE'),
            'Departure deleted.',
          )
        }
      />
      {pending?.kind === 'seats' && (
        <SeatsDialog
          departure={pending.departure}
          busy={busy}
          error={error}
          onClose={() => setPending(null)}
          onSubmit={(capacity) =>
            void run(
              () =>
                pending.departure.id === null
                  ? apiRequest(`${base}/by-start`, 'PUT', {
                      serviceId: pending.departure.serviceId,
                      startsAt: pending.departure.startsAt,
                      capacity,
                    })
                  : apiRequest(`${base}/${pending.departure.id}`, 'PATCH', { capacity }),
              'Seats changed.',
            )
          }
        />
      )}
    </div>
  );
}

function SeatsDialog({
  departure,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  departure: Departure;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (capacity: number) => void;
}) {
  const form = useForm<DepartureCapacityFormValues, unknown, DepartureCapacityFormOutput>({
    resolver: zodResolver(departureCapacityFormSchema),
    defaultValues: { capacity: String(departure.capacity) },
  });
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change seats</DialogTitle>
          <DialogDescription>
            {describe(departure)}. {departure.seatsTaken} booked.
          </DialogDescription>
        </DialogHeader>
        <form
          id="change-seats"
          method="post"
          noValidate
          onSubmit={(e) => void form.handleSubmit(({ capacity }) => onSubmit(capacity))(e)}
          className="grid gap-4"
        >
          <FormField
            control={form.control}
            name="capacity"
            label="Seats"
            inputMode="numeric"
            required
          />
          {error && <Notice tone="error">{error}</Notice>}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Close
          </Button>
          <Button type="submit" form="change-seats" disabled={busy}>
            {busy ? 'Please wait…' : 'Save seats'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
