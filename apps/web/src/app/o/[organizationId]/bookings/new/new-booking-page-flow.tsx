'use client';

import { useRouter } from 'next/navigation';
import { NewBookingFlow } from '../new-booking-steps';

/** The New booking steps on their own page; Cancel and Close go back to the day's bookings. */
export function NewBookingPageFlow({
  organizationId,
  currency,
  today,
  latest,
  date,
  picked,
}: {
  organizationId: string;
  currency: string;
  today: string;
  latest: string;
  date: string;
  picked?: { serviceId: string; departure: string } | undefined;
}) {
  const router = useRouter();
  return (
    <NewBookingFlow
      organizationId={organizationId}
      currency={currency}
      today={today}
      latest={latest}
      date={date}
      picked={picked}
      layout="page"
      onClose={() =>
        router.push(
          `/o/${organizationId}/bookings?${new URLSearchParams({ view: 'list', from: date, to: date })}`,
        )
      }
    />
  );
}
