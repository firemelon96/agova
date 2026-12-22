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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';
import { guestListPath } from '@/lib/bookings';
import { downloadFile } from '@/lib/download';
import { notify } from '@/lib/notify';
import { departureState, departureTimeLabel, formatLocalDate, groupByDate } from '@/lib/departures';

interface DeparturesListProps {
  organizationId: string;
  departures: Departure[];
  /** Owners and admins change, cancel and delete departures (ADR-0004). */
  canManage: boolean;
  /** Owners and admins download a departure's guest list as CSV (`bookings:export`). */
  canExport: boolean;
  /** When the page was rendered, ISO: departures that started by then have no actions. */
  now: string;
}

type Pending = { kind: 'cancel' | 'delete' | 'seats'; departure: Departure } | null;

function describe(d: Departure): string {
  return `${d.serviceName} on ${formatLocalDate(d.localDate)} at ${departureTimeLabel(d)}`;
}

/**
 * Departures in a table, grouped under a row for each local date, with their state, seats and, for
 * owners and admins, their actions.
 */
export function DeparturesList({
  organizationId,
  departures,
  canManage,
  canExport,
  now,
}: DeparturesListProps) {
  const router = useRouter();
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/v1/organizations/${encodeURIComponent(organizationId)}/departures` as const;

  function open(kind: NonNullable<Pending>['kind'], departure: Departure) {
    setError(null);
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
      notify.success(done);
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setBusy(false);
    }
  }

  async function downloadGuests(d: Departure & { id: string }) {
    const error = await downloadFile(
      guestListPath(organizationId, d.id),
      `guests-${d.localDate}-${d.localTime.replace(':', '')}.csv`,
    );
    if (error) notify.error(error);
  }

  const hasActions = canManage || canExport;
  const columns = hasActions ? 5 : 4;
  return (
    <div className="grid gap-6">
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table data-testid="departures-table">
          <TableHeader>
            <TableRow>
              <TableHead className="w-20 sm:w-28">Time</TableHead>
              <TableHead>Trip</TableHead>
              <TableHead className="hidden w-48 sm:table-cell">Status</TableHead>
              <TableHead className="hidden w-52 sm:table-cell">Seats</TableHead>
              {hasActions && (
                <TableHead className="w-12">
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          {groupByDate(departures).map((group) => (
            <TableBody key={group.date} data-testid="departures-day">
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead
                  colSpan={columns}
                  scope="colgroup"
                  className="h-9 text-xs font-semibold text-foreground"
                >
                  {formatLocalDate(group.date)}
                  <span className="ml-2 font-normal text-muted-foreground">
                    {group.departures.length}{' '}
                    {group.departures.length === 1 ? 'departure' : 'departures'}
                  </span>
                </TableHead>
              </TableRow>
              {group.departures.map((d) => {
                const upcoming = Date.parse(d.startsAt) > Date.parse(now);
                // An open date without a departure (ADR-0015): its seats can change, which
                // creates it.
                const isOpen = d.id === null;
                const actionable = canManage && upcoming && d.status === 'SCHEDULED';
                const state = departureState(d);
                // A departure with bookings on it: its guest list, before or after the day.
                const guests = canExport && d.id !== null && d.seatsTaken > 0;
                return (
                  <TableRow key={d.id ?? `${d.serviceId}@${d.startsAt}`} data-testid="departure">
                    <TableCell className="align-top tabular-nums">
                      <span className="font-mono font-medium">{d.localTime}</span>
                      {d.periodName !== null && (
                        <span className="block text-xs text-muted-foreground">{d.periodName}</span>
                      )}
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <Link
                        href={`/o/${organizationId}/services/${d.serviceId}`}
                        className="font-medium break-words hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {d.serviceName}
                      </Link>
                      {/* On phones the state and seats go under the trip's name. */}
                      <span className="mt-2 grid justify-items-start gap-2 sm:hidden">
                        <Badge variant={state.variant} title={state.title}>
                          {state.label}
                        </Badge>
                        <Seats departure={d} />
                      </span>
                    </TableCell>
                    <TableCell className="hidden align-top sm:table-cell">
                      <Badge variant={state.variant} title={state.title}>
                        {state.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden align-top sm:table-cell">
                      <Seats departure={d} />
                    </TableCell>
                    {hasActions && (
                      <TableCell className="align-top">
                        {(actionable || guests) && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="-my-2"
                                aria-label={`Actions for ${describe(d)}`}
                              >
                                <MoreHorizontal aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {guests && (
                                <DropdownMenuItem
                                  onSelect={() => void downloadGuests({ ...d, id: d.id! })}
                                >
                                  Download guest list
                                </DropdownMenuItem>
                              )}
                              {actionable && !d.isPrivate && (
                                <DropdownMenuItem onSelect={() => open('seats', d)}>
                                  Change seats
                                </DropdownMenuItem>
                              )}
                              {actionable && !isOpen && (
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
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          ))}
        </Table>
      </div>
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

/**
 * Seats booked of the capacity, with a bar; a cancelled or private trip, or one held by a private
 * package, has none to sell.
 */
function Seats({ departure: d }: { departure: Departure }) {
  if (d.status === 'CANCELLED') return <span className="text-sm text-muted-foreground">—</span>;
  if (d.isPrivate) {
    return (
      <span className="text-sm text-muted-foreground">
        {d.serviceKind === 'TRANSFER' ? 'Whole vehicle, one group' : 'Whole trip, one group'}
      </span>
    );
  }
  // A private package of the tour holds these days (ADR-0014 decision 5): nothing is for sale.
  if (d.closedByPackage) return <span className="text-sm text-muted-foreground">None on sale</span>;
  const taken = Math.min(d.seatsTaken, d.capacity);
  const percent = d.capacity > 0 ? Math.round((taken / d.capacity) * 100) : 0;
  // The bar, then "14 of 20" (Departures board); seats left are read out and shown on hover.
  return (
    <span
      className="flex w-full max-w-52 items-center gap-2.5 text-sm"
      title={`${d.seatsLeft} left`}
    >
      <span aria-hidden="true" className="block h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <span
          className={`block h-full rounded-full ${d.seatsLeft === 0 ? 'bg-warning' : 'bg-primary'}`}
          style={{ width: `${percent}%` }}
        />
      </span>
      <span className="min-w-16 text-right whitespace-nowrap tabular-nums">
        {d.seatsTaken} of {d.capacity}
        <span className="sr-only"> booked, {d.seatsLeft} left</span>
      </span>
    </span>
  );
}
