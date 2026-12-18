'use client';

import {
  declineRequestFormSchema,
  REQUEST_PAY_HOURS,
  REQUEST_PAY_MIN_MINUTES,
  type Booking,
  type DeclineRequest,
  type DeclineRequestFormValues,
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
import { notify } from '@/lib/notify';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';
import { formatInstant } from '@/lib/bookings';
import { formatMoney } from '@/lib/services';

interface RequestActionsProps {
  organizationId: string;
  booking: Booking;
  timezone: string;
  /**
   * The departure starts too soon for the guest to pay a deposit online (REQUEST_PAY_MIN_MINUTES):
   * a request with one can then only be declined. The API refuses the approval anyway.
   */
  tooLateToPay: boolean;
}

/**
 * Approving or declining a guest's request (ADR-0004 decision 3) while it waits. The API decides
 * whether it still can; this says what each answer does.
 */
export function RequestActions({
  organizationId,
  booking,
  timezone,
  tooLateToPay,
}: RequestActionsProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'approve' | 'decline' | null>(null);
  const base =
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings/${booking.id}` as const;
  const deposit = booking.depositAmount;
  const canApprove = deposit === null || !tooLateToPay;

  async function answer(action: 'approve' | 'decline', body: DeclineRequest = {}) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest(`${base}/${action}`, 'POST', body);
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      setDialog(null);
      notify.success(action === 'approve' ? 'Request approved.' : 'Request declined.');
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    if (busy) return;
    setDialog(null);
    setError(null);
  };

  return (
    <section
      aria-labelledby="request-heading"
      className="grid gap-3 rounded-xl border border-warning/40 bg-warning-subtle p-6"
      data-testid="request-actions"
    >
      <h3 id="request-heading" className="font-semibold">
        Booking request
      </h3>
      <p className="text-sm">
        The guest asked to book online. Approve or decline
        {booking.holdExpiresAt ? ` by ${formatInstant(booking.holdExpiresAt, timezone)}` : ''};
        otherwise the request expires and its {booking.seatsHeld}{' '}
        {booking.seatsHeld === 1 ? 'seat goes' : 'seats go'} back on sale. The guest is emailed your
        answer.
      </p>
      {!canApprove && (
        <p className="text-sm" data-testid="too-late-to-pay">
          The departure starts in less than {REQUEST_PAY_MIN_MINUTES} minutes: too soon for the
          guest to pay the deposit online. Contact the guest, or decline the request.
        </p>
      )}
      {error && dialog === null && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        {canApprove && (
          <Button type="button" disabled={busy} onClick={() => setDialog('approve')}>
            Approve
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => setDialog('decline')}
        >
          Decline
        </Button>
      </div>

      {dialog === 'approve' && (
        <Dialog open onOpenChange={(next) => !next && close()}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Approve this request?</DialogTitle>
              <DialogDescription>
                {deposit === null
                  ? 'The booking is confirmed now, and the guest is emailed.'
                  : `The guest is emailed a link to pay the deposit of ${formatMoney(deposit, booking.currency)} online within ${REQUEST_PAY_HOURS} hours (or before the departure, if sooner). The booking is confirmed once it is paid; if not, the seats are released.`}
              </DialogDescription>
            </DialogHeader>
            {error && <Notice tone="error">{error}</Notice>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close} disabled={busy}>
                Not now
              </Button>
              <Button type="button" onClick={() => void answer('approve')} disabled={busy}>
                {busy ? 'Please wait…' : 'Approve'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {dialog === 'decline' && (
        <DeclineDialog
          busy={busy}
          error={error}
          seats={booking.seatsHeld}
          onClose={close}
          onSubmit={(body) => answer('decline', body)}
        />
      )}
    </section>
  );
}

function DeclineDialog({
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
  onSubmit: (body: DeclineRequest) => Promise<void>;
}) {
  const form = useForm<DeclineRequestFormValues, unknown, DeclineRequest>({
    resolver: zodResolver(declineRequestFormSchema),
    defaultValues: { note: '' },
  });
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Decline this request?</DialogTitle>
          <DialogDescription>
            Its {seats} {seats === 1 ? 'seat goes' : 'seats go'} back on sale. The guest is emailed
            that you could not accept it, with your contact details.
          </DialogDescription>
        </DialogHeader>
        <form
          id="decline-request"
          method="post"
          noValidate
          onSubmit={(e) => void form.handleSubmit((body) => onSubmit(body))(e)}
          className="grid gap-4"
        >
          <FormField
            control={form.control}
            name="note"
            label="Note for your team"
            hint="Optional. Kept in the booking's history; the guest does not see it."
          />
          {error && <Notice tone="error">{error}</Notice>}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Not now
          </Button>
          <Button type="submit" form="decline-request" variant="destructive" disabled={busy}>
            {busy ? 'Please wait…' : 'Decline'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
