'use client';

import { guestBookingResponseSchema, type GuestBookingFormOutput } from '@agova/validation';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  API_GENERIC_ERROR,
  API_NETWORK_ERROR,
  apiErrorMessage,
  apiRequest,
} from '@/lib/api-client';
import { bookingLinkPath } from '@/lib/booking-link';
import { safePayUrl } from '@/lib/payments';
import type { PublicChannel } from '@/lib/public-paths';

/** Sends a guest's booking on a departure, a tour's or a transfer's, then goes on to pay or see it. */
export function useGuestBooking(slug: string, channel: PublicChannel) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function submit(request: GuestBookingFormOutput) {
    setError(null);
    try {
      const res = await apiRequest(
        `/api/v1/public/organizations/${encodeURIComponent(slug)}/bookings`,
        'POST',
        // In the widget, PayMongo returns the guest to the widget's booking page (ADR-0006).
        { ...request, returnTo: channel },
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = guestBookingResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      const link = bookingLinkPath(slug, parsed.data.booking.reference, parsed.data.token, channel);
      const payUrl = safePayUrl(parsed.data.booking.deposit?.payUrl);
      // In the widget, PayMongo cannot open inside the frame: the booking page offers it in a new
      // tab, from the guest's own click, so pop-up blockers let it through (ADR-0006 decision 5).
      if (payUrl && channel === 'page') {
        // PayMongo's hosted page: the seats are held while the guest pays there. The form's
        // history entry becomes the booking link first, so "back" from PayMongo shows the
        // booking (reference, hold, Pay deposit) rather than a new form that would book again.
        window.history.replaceState(null, '', link);
        window.location.assign(payUrl);
        return;
      }
      router.push(link);
    } catch {
      setError(API_NETWORK_ERROR);
    }
  }

  return { error, submit };
}
