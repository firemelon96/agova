'use client';

import { EDITABLE_STATUSES } from '@agova/booking';
import {
  cancelBookingFormSchema,
  type BookingDetail,
  type CancelBookingFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { EditBookingForm } from '../edit-booking-form';

interface BookingActionsProps {
  organizationId: string;
  booking: BookingDetail;
}

const EDITABLE: ReadonlySet<string> = new Set(EDITABLE_STATUSES);

/** Sends one status change or cancellation; the API decides whether it still applies. */
function useBookingRequest() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function run(
    request: () => Promise<Response>,
    done: string,
    onError: (message: string) => void,
  ): Promise<boolean> {
    setBusy(true);
    try {
      const res = await request();
      if (!res.ok) {
        onError(await apiErrorMessage(res));
        return false;
      }
      notify.success(done);
      router.refresh();
      return true;
    } catch {
      notify.networkError();
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, run };
}

function bookingPath(organizationId: string, booking: BookingDetail) {
  return `/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings/${booking.id}` as const;
}

/**
 * The page's own actions, beside the guest's name (Current app board, Booking): marking the
 * booking completed or no-show once its departure or rental has started, and editing the guest's details.
 */
export function BookingHeaderActions({
  organizationId,
  booking,
  started,
}: BookingActionsProps & {
  /** Whether the departure has started, when the page was rendered. */
  started: boolean;
}) {
  const router = useRouter();
  const { busy, run } = useBookingRequest();
  const [editing, setEditing] = useState(false);
  const base = bookingPath(organizationId, booking);
  const markable = started && ['CONFIRMED', 'COMPLETED', 'NO_SHOW'].includes(booking.status);
  const editable = EDITABLE.has(booking.status);
  if (!markable && !editable) return null;

  function mark(status: 'COMPLETED' | 'NO_SHOW', done: string) {
    void run(
      () => apiRequest(`${base}/status`, 'POST', { status }),
      done,
      (message) => notify.error(message),
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      {markable && booking.status !== 'NO_SHOW' && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={busy}
          onClick={() => mark('NO_SHOW', 'Marked as no-show.')}
        >
          Mark as no-show
        </Button>
      )}
      {markable && booking.status !== 'COMPLETED' && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={busy}
          onClick={() => mark('COMPLETED', 'Marked as completed.')}
        >
          Mark as completed
        </Button>
      )}
      {editable && (
        <Button type="button" size="lg" onClick={() => setEditing(true)} data-testid="booking-edit">
          Edit booking
        </Button>
      )}
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit booking</DialogTitle>
            <DialogDescription>
              {(booking.departure ?? booking.rental ?? booking.stay)?.serviceName} · Ref.{' '}
              {booking.reference}
            </DialogDescription>
          </DialogHeader>
          <EditBookingForm
            organizationId={organizationId}
            booking={booking}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              router.refresh();
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Cancelling a booking that still holds seats or items, at the foot of its Booking card. */
export function CancelBooking({
  organizationId,
  booking,
  inHeader = false,
  refund = null,
}: BookingActionsProps & {
  /** What of a stay's deposit is due back if it is cancelled today. */
  refund?: string | null;
  /** Beside the page's other actions, not at the foot of its card. */
  inHeader?: boolean;
}) {
  const { busy, run } = useBookingRequest();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (booking.status !== 'PENDING' && booking.status !== 'CONFIRMED') return null;

  return (
    <div className={inHeader ? undefined : 'flex justify-end border-t pt-4'}>
      <Button
        type="button"
        variant={inHeader ? 'outline' : 'destructive'}
        size={inHeader ? 'lg' : 'default'}
        disabled={busy}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Cancel booking
      </Button>
      {open && (
        <CancelDialog
          busy={busy}
          error={error}
          refund={refund}
          freed={
            booking.stay
              ? `${booking.stay.rooms} ${booking.stay.rooms === 1 ? 'room is' : 'rooms are'} free again on these nights`
              : booking.rental
                ? `${booking.rental.count} ${booking.rental.count === 1 ? 'item is' : 'items are'} free again`
                : `${booking.seatsHeld} ${booking.seatsHeld === 1 ? 'seat goes' : 'seats go'} back on sale`
          }
          onClose={() => setOpen(false)}
          onSubmit={async (reason) => {
            setError(null);
            if (
              await run(
                () =>
                  apiRequest(`${bookingPath(organizationId, booking)}/cancel`, 'POST', { reason }),
                'Booking cancelled.',
                setError,
              )
            ) {
              setOpen(false);
            }
          }}
        />
      )}
    </div>
  );
}

function CancelDialog({
  busy,
  error,
  refund,
  freed,
  onClose,
  onSubmit,
}: {
  busy: boolean;
  error: string | null;
  refund: string | null;
  /** "2 seats go back on sale", "1 item is free again". */
  freed: string;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const form = useForm<CancelBookingFormValues>({
    resolver: zodResolver(cancelBookingFormSchema),
    defaultValues: { reason: '' },
  });
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel this booking?</DialogTitle>
          <DialogDescription>
            Its {freed}. Money already paid stays recorded until it is refunded.
          </DialogDescription>
        </DialogHeader>
        {refund && (
          <div data-testid="refund-due">
            <Notice tone="info">{refund}</Notice>
          </div>
        )}
        <form
          id="cancel-booking"
          method="post"
          noValidate
          onSubmit={(e) => void form.handleSubmit(({ reason }) => onSubmit(reason))(e)}
          className="grid gap-4"
        >
          <FormField control={form.control} name="reason" label="Reason" required />
          {error && <Notice tone="error">{error}</Notice>}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Keep booking
          </Button>
          <Button type="submit" form="cancel-booking" variant="destructive" disabled={busy}>
            {busy ? 'Please wait…' : 'Cancel booking'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
