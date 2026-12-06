'use client';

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
import { API_NETWORK_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';

interface BookingActionsProps {
  organizationId: string;
  booking: BookingDetail;
  /** Whether the departure has started, when the page was rendered. */
  started: boolean;
}

/**
 * Cancelling a booking, and marking it completed or no-show once its departure has started. The
 * API decides; these only offer what can apply.
 */
export function BookingActions({ organizationId, booking, started }: BookingActionsProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const base =
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings/${booking.id}` as const;
  const cancellable = booking.status === 'PENDING' || booking.status === 'CONFIRMED';
  const markable = started && ['CONFIRMED', 'COMPLETED', 'NO_SHOW'].includes(booking.status);

  async function run(request: () => Promise<Response>, done: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await request();
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return false;
      }
      setMessage(done);
      router.refresh();
      return true;
    } catch {
      setError(API_NETWORK_ERROR);
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!cancellable && !markable) return null;

  return (
    <section className="grid gap-3" aria-labelledby="actions-heading">
      <h3 id="actions-heading" className="font-semibold">
        Booking
      </h3>
      {message && <Notice tone="success">{message}</Notice>}
      {error && !cancelOpen && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        {markable && booking.status !== 'COMPLETED' && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(
                () => apiRequest(`${base}/status`, 'POST', { status: 'COMPLETED' }),
                'Marked as completed.',
              )
            }
          >
            Mark completed
          </Button>
        )}
        {markable && booking.status !== 'NO_SHOW' && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(
                () => apiRequest(`${base}/status`, 'POST', { status: 'NO_SHOW' }),
                'Marked as no-show.',
              )
            }
          >
            Mark no-show
          </Button>
        )}
        {cancellable && (
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setError(null);
              setCancelOpen(true);
            }}
          >
            Cancel booking
          </Button>
        )}
      </div>
      {cancelOpen && (
        <CancelDialog
          busy={busy}
          error={error}
          seats={booking.seatsHeld}
          onClose={() => setCancelOpen(false)}
          onSubmit={async (reason) => {
            if (
              await run(
                () => apiRequest(`${base}/cancel`, 'POST', { reason }),
                'Booking cancelled.',
              )
            ) {
              setCancelOpen(false);
            }
          }}
        />
      )}
    </section>
  );
}

function CancelDialog({
  busy,
  error,
  seats,
  onClose,
  onSubmit,
}: {
  busy: boolean;
  error: string | null;
  seats: number;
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
            Its {seats} {seats === 1 ? 'seat goes' : 'seats go'} back on sale. Money already paid
            stays recorded until it is refunded.
          </DialogDescription>
        </DialogHeader>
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
