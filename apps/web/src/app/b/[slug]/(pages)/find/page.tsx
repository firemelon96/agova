import type { Metadata } from 'next';
import { FindBookingForm } from './find-booking-form';

export const metadata: Metadata = { title: 'Find my booking' };

/** Finding a booking again by its reference and the guest's phone or email (ADR-0004 slice 2). */
export default async function FindBookingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <section aria-labelledby="find-heading" className="grid max-w-md gap-4">
      <div className="grid gap-1">
        <h2 id="find-heading" className="text-xl font-semibold tracking-tight">
          Find my booking
        </h2>
        <p className="text-sm text-muted-foreground">
          Enter the reference you got when booking, and the phone number or email you booked with.
        </p>
      </div>
      <FindBookingForm slug={slug} />
    </section>
  );
}
