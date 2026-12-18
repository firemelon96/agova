'use client';

import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { NewBookingSteps } from './new-booking-steps';

/**
 * "New booking": the steps in a dialog, starting on the day shown (the bookings header, and the
 * Overview's).
 */
export function NewBookingButton({
  organizationId,
  currency,
  today,
  latest,
  date,
  size = 'lg',
}: {
  organizationId: string;
  currency: string;
  today: string;
  latest: string;
  date: string;
  size?: 'sm' | 'default' | 'lg';
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const start = date < today ? today : date > latest ? latest : date;
  return (
    <>
      <Button type="button" size={size} onClick={() => setOpen(true)}>
        <Plus aria-hidden /> New booking
      </Button>
      <NewBookingSteps
        organizationId={organizationId}
        currency={currency}
        today={today}
        latest={latest}
        date={open ? start : null}
        onOpenChange={setOpen}
        onCreated={() => router.refresh()}
      />
    </>
  );
}
