'use client';

import {
  bookingLookupRequestSchema,
  bookingLookupResponseSchema,
  type BookingLookupRequest,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  API_GENERIC_ERROR,
  API_NETWORK_ERROR,
  apiErrorMessage,
  apiRequest,
} from '@/lib/api-client';
import { bookingLinkPath } from '@/lib/booking-link';
import { useKumpasOrigin } from '@/components/own-domain';

type LookupOutput = z.output<typeof bookingLookupRequestSchema>;

/** Reference plus phone or email; on a match, opens the booking's link. */
export function FindBookingForm({ slug }: { slug: string }) {
  const router = useRouter();
  const ownDomain = useKumpasOrigin() !== null;
  const [error, setError] = useState<string | null>(null);
  const form = useForm<BookingLookupRequest, unknown, LookupOutput>({
    resolver: zodResolver(bookingLookupRequestSchema),
    defaultValues: { reference: '', contact: '' },
  });
  const pending = form.formState.isSubmitting;

  async function onSubmit(request: LookupOutput) {
    setError(null);
    try {
      const res = await apiRequest(
        `/api/v1/public/organizations/${encodeURIComponent(slug)}/bookings/lookup`,
        'POST',
        request,
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = bookingLookupResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      router.push(
        bookingLinkPath(slug, parsed.data.reference, parsed.data.token, 'page', ownDomain),
      );
    } catch {
      setError(API_NETWORK_ERROR);
    }
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      aria-label="Find my booking"
      className="grid gap-4"
    >
      <FormField
        control={form.control}
        name="reference"
        label="Booking reference"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        required
      />
      <FormField
        control={form.control}
        name="contact"
        label="Phone number or email"
        autoComplete="off"
        required
      />
      {error && <Notice tone="error">{error}</Notice>}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : 'Find booking'}
        </Button>
      </div>
    </form>
  );
}
