'use client';

import type { ServiceKind } from '@agova/validation';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { NewBookingSteps } from './new-booking-steps';
import { NewBookingTrigger } from './new-booking-trigger';
import { NewRentalBookingDialog } from './new-rental-booking';
import { NewStayBookingDialog } from './new-stay-booking';

/**
 * "New booking": the steps in a dialog, starting on the day shown (the bookings header, and the
 * Overview's). With more than one type it asks first what is being booked (bookings by type); a
 * rental opens the rental steps (ADR-0021), and accommodation those of a stay (ADR-0022). On a
 * listing's own page (`serviceId`) the stay's steps start on its nights.
 */
export function NewBookingButton({
  organizationId,
  currency,
  today,
  latest,
  date,
  kinds = [],
  kind = null,
  serviceId,
  size = 'lg',
  className,
}: {
  organizationId: string;
  currency: string;
  today: string;
  latest: string;
  date: string;
  /** The types the business has; with one or none, no question. */
  kinds?: readonly ServiceKind[];
  /** The type tab open, whose trips the steps list; null on All. */
  kind?: ServiceKind | null;
  /** The accommodation to book. */
  serviceId?: string;
  size?: 'sm' | 'default' | 'lg';
  /** Classes for the button, such as `w-full sm:w-auto` on the bookings page. */
  className?: string;
}) {
  const router = useRouter();
  // The type picked, or null for every trip; undefined while closed.
  const [picked, setPicked] = useState<ServiceKind | null | undefined>(undefined);
  const start = date < today ? today : date > latest ? latest : date;
  return (
    <>
      <NewBookingTrigger
        kinds={kinds}
        kind={kind}
        size={size}
        className={className}
        onPick={setPicked}
      />
      <NewBookingSteps
        organizationId={organizationId}
        currency={currency}
        today={today}
        latest={latest}
        date={
          picked !== undefined && picked !== 'RENTAL' && picked !== 'ACCOMMODATION' ? start : null
        }
        kind={picked ?? null}
        onOpenChange={(open) => {
          if (!open) setPicked(undefined);
        }}
        onCreated={() => router.refresh()}
      />
      <NewRentalBookingDialog
        organizationId={organizationId}
        currency={currency}
        today={today}
        latest={latest}
        date={picked === 'RENTAL' ? start : null}
        onOpenChange={(open) => {
          if (!open) setPicked(undefined);
        }}
        onCreated={() => router.refresh()}
      />
      <NewStayBookingDialog
        organizationId={organizationId}
        currency={currency}
        today={today}
        latest={latest}
        date={picked === 'ACCOMMODATION' ? start : null}
        serviceId={serviceId}
        onOpenChange={(open) => {
          if (!open) setPicked(undefined);
        }}
        onCreated={() => router.refresh()}
      />
    </>
  );
}
