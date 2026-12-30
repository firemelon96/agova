'use client';

import {
  bookingResponseSchema,
  emptyPaymentForm,
  paymentFormSchema,
  voidPaymentFormSchema,
  type BookingDetail,
  type Payment,
  type PaymentFormOutput,
  type PaymentFormValues,
  type VoidPaymentFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormSelect } from '@/components/form-select';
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
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { formatInstant, PAYMENT_METHODS, paymentMethodLabel } from '@/lib/bookings';
import { onlinePaymentStatus } from '@/lib/payments';
import { formatMoney } from '@/lib/services';

interface PaymentsPanelProps {
  organizationId: string;
  booking: BookingDetail;
  timezone: string;
  /** Owners and admins void payments and record refunds (`payments:adjust`). */
  canAdjust: boolean;
  /** False where the page already lists what makes up the price, as a stay's nights. */
  showLines?: boolean;
}

type Mode = 'PAYMENT' | 'REFUND' | null;

/** The booking's money: what is due, each payment and refund, and the forms to add them. */
export function PaymentsPanel({
  organizationId,
  booking,
  timezone,
  canAdjust,
  showLines = true,
}: PaymentsPanelProps) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [voiding, setVoiding] = useState<Payment | null>(null);
  const { payment: summary, currency } = booking;
  const base =
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings/${booking.id}` as const;
  // A waiting request is answered first; the API refuses a payment until then.
  const awaitingAnswer =
    booking.status === 'PENDING' && booking.request !== null && booking.request.approvedAt === null;
  const takesPayments =
    booking.status !== 'CANCELLED' && booking.status !== 'EXPIRED' && !awaitingAnswer;
  const refundable = summary.paidAmount - summary.refundedAmount > 0;

  function done(text: string) {
    setMode(null);
    setVoiding(null);
    notify.success(text);
    router.refresh();
  }

  const row = 'flex justify-between gap-3';
  return (
    <section
      className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-6 lg:col-start-2 lg:row-span-2 lg:row-start-1"
      aria-labelledby="payments-heading"
    >
      <h2 id="payments-heading" className="text-base font-semibold">
        Payments
      </h2>
      <dl className="grid gap-2 text-sm" data-testid="payment-summary">
        {(showLines ? booking.price.lines : []).map((l, i) => (
          <div key={i} className={row}>
            <dt className="text-muted-foreground">
              {l.label}
              {l.kind !== 'PRIVATE' ? ` × ${l.quantity}` : ''}
              {l.collection === 'INCLUDED' ? ' (included)' : ''}
              {l.collection === 'PAY_ON_DAY' ? ' (paid on the day)' : ''}
            </dt>
            <dd className="tabular-nums">{formatMoney(l.amount, currency)}</dd>
          </div>
        ))}
        {showLines && booking.price.overrideReason !== null && (
          <div className={row}>
            <dt className="break-words text-muted-foreground">
              Price charged instead ({booking.price.overrideReason})
            </dt>
            <dd className="tabular-nums">{formatMoney(booking.price.priceAmount, currency)}</dd>
          </div>
        )}
        <div className={showLines ? `${row} border-t pt-2` : row}>
          <dt className="text-muted-foreground">Total</dt>
          <dd className="tabular-nums">{formatMoney(booking.price.totalAmount, currency)}</dd>
        </div>
        {/* A cancelled or expired booking is charged nothing. */}
        {summary.amountDue !== booking.price.totalAmount && (
          <div className={row}>
            <dt className="text-muted-foreground">Due</dt>
            <dd className="tabular-nums">{formatMoney(summary.amountDue, currency)}</dd>
          </div>
        )}
        <div className={row}>
          <dt className="text-muted-foreground">Paid</dt>
          <dd className="tabular-nums">{formatMoney(summary.paidAmount, currency)}</dd>
        </div>
        {summary.refundedAmount > 0 && (
          <div className={row}>
            <dt className="text-muted-foreground">Refunded</dt>
            <dd className="tabular-nums">{formatMoney(summary.refundedAmount, currency)}</dd>
          </div>
        )}
        <div className={`${row} border-t pt-2 font-semibold`}>
          <dt>{summary.balanceAmount < 0 ? 'Owed to guest' : 'Balance'}</dt>
          <dd className="tabular-nums" data-testid="balance">
            {formatMoney(Math.abs(summary.balanceAmount), currency)}
          </dd>
        </div>
      </dl>
      {booking.price.payOnDayAmount > 0 && summary.amountDue > 0 && (
        <p className="text-xs text-muted-foreground">
          The total includes {formatMoney(booking.price.payOnDayAmount, currency)} of fees paid on
          the day.
        </p>
      )}

      {booking.payments.length > 0 && (
        <ul className="grid gap-2 text-sm" data-testid="payments">
          {booking.payments.map((p) => {
            const online = onlinePaymentStatus(p);
            return (
              <li
                key={p.id}
                className="flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5"
              >
                <div className={p.voided ? 'min-w-0 text-muted-foreground' : 'min-w-0'}>
                  <p className="font-medium break-words">
                    {p.kind === 'REFUND' ? 'Refund' : 'Payment'} ·{' '}
                    {online
                      ? p.method
                        ? `${paymentMethodLabel(p.method)} via PayMongo`
                        : 'PayMongo'
                      : paymentMethodLabel(p.method)}
                  </p>
                  <p className="text-xs break-words text-muted-foreground">
                    {formatInstant(p.receivedAt ?? p.createdAt, timezone)}
                    {p.recordedBy ? ` · ${p.recordedBy.name}` : ''}
                    {p.reference ? ` · ${p.reference}` : ''}
                  </p>
                  {p.note && <p className="text-xs break-words whitespace-pre-line">{p.note}</p>}
                  {p.voided && (
                    <p className="text-xs">
                      Voided {formatInstant(p.voided.at, timezone)}
                      {p.voided.by ? ` by ${p.voided.by.name}` : ''}: {p.voided.reason}
                    </p>
                  )}
                  {online ? (
                    <Badge
                      variant={online.tone}
                      className="mt-1"
                      data-testid="online-payment-status"
                    >
                      {online.label}
                    </Badge>
                  ) : (
                    p.voided && (
                      <Badge variant="secondary" className="mt-1">
                        Voided
                      </Badge>
                    )
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span
                    className={
                      p.voided ? 'tabular-nums line-through text-muted-foreground' : 'tabular-nums'
                    }
                  >
                    {p.kind === 'REFUND' ? '−' : ''}
                    {formatMoney(p.amount, p.currency)}
                  </span>
                  {!online && !p.voided && canAdjust && p.provider === 'MANUAL' && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-muted-foreground"
                      onClick={() => setVoiding(p)}
                      aria-label={`Void ${p.kind === 'REFUND' ? 'refund' : 'payment'} of ${formatMoney(p.amount, p.currency)}`}
                    >
                      Void
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {awaitingAnswer && (
        <p className="text-sm text-muted-foreground" data-testid="payments-after-answer">
          Approve or decline the request before recording a payment.
        </p>
      )}
      {(takesPayments || (canAdjust && refundable)) && (
        <div className="flex flex-wrap gap-2">
          {takesPayments && (
            <Button type="button" variant="secondary" onClick={() => setMode('PAYMENT')}>
              Record payment
            </Button>
          )}
          {canAdjust && refundable && (
            <Button type="button" variant="outline" onClick={() => setMode('REFUND')}>
              Refund
            </Button>
          )}
        </div>
      )}

      <Dialog open={mode !== null} onOpenChange={(next) => !next && setMode(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{mode === 'REFUND' ? 'Record a refund' : 'Record a payment'}</DialogTitle>
            <DialogDescription>
              {mode === 'REFUND'
                ? 'Money given back to the guest outside Kumpas.'
                : 'Money the guest paid you outside Kumpas, such as cash or a transfer.'}
            </DialogDescription>
          </DialogHeader>
          {mode !== null && (
            <PaymentForm
              key={mode}
              kind={mode}
              path={`${base}/${mode === 'PAYMENT' ? 'payments' : 'refunds'}`}
              currency={currency}
              suggested={
                mode === 'PAYMENT'
                  ? Math.max(summary.balanceAmount, 0)
                  : Math.min(
                      summary.paidAmount - summary.refundedAmount,
                      Math.max(-summary.balanceAmount, 0) || Infinity,
                    )
              }
              onCancel={() => setMode(null)}
              onDone={() => done(mode === 'PAYMENT' ? 'Payment recorded.' : 'Refund recorded.')}
            />
          )}
        </DialogContent>
      </Dialog>

      {voiding && (
        <VoidDialog
          path={`${base}/payments/${voiding.id}/void`}
          payment={voiding}
          onClose={() => setVoiding(null)}
          onDone={() => done('Payment voided.')}
        />
      )}
    </section>
  );
}

function toInput(minor: number): string {
  if (!Number.isFinite(minor) || minor <= 0) return '';
  const whole = Math.trunc(minor / 100);
  const cents = minor % 100;
  return cents === 0 ? String(whole) : `${whole}.${String(cents).padStart(2, '0')}`;
}

function PaymentForm({
  kind,
  path,
  currency,
  suggested,
  onCancel,
  onDone,
}: {
  kind: 'PAYMENT' | 'REFUND';
  path: `/api/v1/${string}`;
  currency: string;
  suggested: number;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  // One key per payment this form records; a retry after a lost response records it once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<PaymentFormValues, unknown, PaymentFormOutput>({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: { ...emptyPaymentForm(idempotencyKey), amount: toInput(suggested) },
  });
  const pending = form.formState.isSubmitting;

  async function onSubmit(request: PaymentFormOutput) {
    setError(null);
    try {
      const res = await apiRequest(path, 'POST', request);
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      if (!bookingResponseSchema.safeParse(await res.json()).success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      onDone();
    } catch {
      notify.networkError();
    }
  }

  const label = kind === 'PAYMENT' ? 'payment' : 'refund';
  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      aria-label={`Record ${label}`}
      className="grid gap-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={form.control}
          name="amount"
          label={`Amount (${currency})`}
          inputMode="decimal"
          required
        />
        <FormSelect
          control={form.control}
          name="method"
          label={kind === 'PAYMENT' ? 'Paid by' : 'Given back by'}
          placeholder="Pick one"
          required
          options={PAYMENT_METHODS.map((m) => ({ value: m, label: paymentMethodLabel(m) }))}
        />
      </div>
      <FormField
        control={form.control}
        name="reference"
        label="Reference number"
        hint="Optional, such as the GCash or bank reference."
      />
      <FormField control={form.control} name="note" label="Note" hint="Optional." />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Close
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : `Save ${label}`}
        </Button>
      </div>
    </form>
  );
}

function VoidDialog({
  path,
  payment,
  onClose,
  onDone,
}: {
  path: `/api/v1/${string}`;
  payment: Payment;
  onClose: () => void;
  onDone: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const form = useForm<VoidPaymentFormValues>({
    resolver: zodResolver(voidPaymentFormSchema),
    defaultValues: { reason: '' },
  });
  const pending = form.formState.isSubmitting;

  async function onSubmit({ reason }: VoidPaymentFormValues) {
    setError(null);
    try {
      const res = await apiRequest(path, 'POST', { reason });
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      onDone();
    } catch {
      notify.networkError();
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Void this {payment.kind === 'REFUND' ? 'refund' : 'payment'}?</DialogTitle>
          <DialogDescription>
            {formatMoney(payment.amount, payment.currency)} by {paymentMethodLabel(payment.method)}.
            Use this for a mistake: it stays on the booking, marked voided, and no longer counts.
          </DialogDescription>
        </DialogHeader>
        <form
          id="void-payment"
          method="post"
          noValidate
          onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
          className="grid gap-4"
        >
          <FormField control={form.control} name="reason" label="Reason" required />
          {error && <Notice tone="error">{error}</Notice>}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Keep it
          </Button>
          <Button type="submit" form="void-payment" variant="destructive" disabled={pending}>
            {pending ? 'Please wait…' : 'Void'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
