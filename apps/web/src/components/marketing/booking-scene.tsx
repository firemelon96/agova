import { Check } from 'lucide-react';
import Image from 'next/image';
import lagoon from '@/assets/marketing/lagoon.jpg';
import { cn } from '@/lib/utils';
import { ShownBusinessName } from './business-name';

const BOOKINGS = [
  { name: 'Maria Santos', trip: 'Tour A, 2 adults', paid: true, isNew: true },
  { name: 'Jun Reyes', trip: 'Tour A, 4 adults', paid: true },
  { name: 'Ella Cruz', trip: 'Sunrise kayak, 2 adults', paid: false },
];

/**
 * The hero's picture: a guest books on a phone, and the booking arrives in the operator's list. It
 * plays once; with reduced motion it is still, already at the end. Drawn from page elements, in
 * the light theme (its section has .light), so it needs no image but the photo.
 */
export function BookingScene() {
  return (
    <div
      role="img"
      aria-label="A guest books Tour A on a phone and pays a 1,080 peso deposit. The booking appears at the top of the operator’s Bookings list."
      className="relative text-foreground max-md:mx-auto max-md:w-full max-md:max-w-[420px] md:h-[470px] md:w-[600px] md:flex-none"
    >
      <div className="mx-auto w-[252px] overflow-hidden rounded-[32px] border-[7px] border-foreground bg-card shadow-2xl md:absolute md:top-0 md:left-0 md:z-10 md:w-[264px]">
        <p className="line-clamp-2 px-3.5 pt-3.5 pb-2.5 font-display text-[17px] leading-[22px] font-bold wrap-anywhere">
          <ShownBusinessName />
        </p>
        <Image
          src={lagoon}
          alt=""
          loading="eager"
          className="h-[130px] w-full object-cover"
          sizes="250px"
        />
        <div className="grid gap-2.5 p-3.5 text-sm max-md:pb-9">
          <p>
            <b className="block text-base font-semibold">Island hopping Tour A</b>
            <span className="text-muted-foreground">₱1,800 per adult</span>
          </p>
          <div className="grid grid-cols-3 gap-1.5 text-center font-semibold">
            <span className="rounded-md border py-1.5">Fri 18</span>
            <span className="rounded-md border border-primary bg-primary py-1.5 text-primary-foreground motion-safe:animate-in motion-safe:delay-700 motion-safe:duration-300 motion-safe:fill-mode-both motion-safe:fade-in-25 motion-safe:zoom-in-92">
              Sat 19
            </span>
            <span className="rounded-md border py-1.5">Sun 20</span>
          </div>
          <p className="flex justify-between">
            <span className="text-muted-foreground">2 adults</span>
            <b className="font-semibold">₱3,600</b>
          </p>
          <div className="relative h-11 text-[15px] font-semibold text-primary-foreground">
            <span className="absolute inset-0 flex items-center justify-center rounded-md bg-primary">
              Pay ₱1,080 deposit
            </span>
            <span className="absolute inset-0 flex items-center justify-center gap-1.5 rounded-md bg-success-text motion-safe:animate-in motion-safe:delay-[1700ms] motion-safe:duration-250 motion-safe:fill-mode-both motion-safe:fade-in-0">
              <Check aria-hidden="true" className="size-4.5" strokeWidth={2.6} />
              ₱1,080 deposit paid
            </span>
          </div>
        </div>
      </div>
      <div className="relative z-10 -mt-5 overflow-hidden rounded-[14px] bg-card shadow-2xl md:absolute md:top-[104px] md:right-0 md:z-0 md:mt-0 md:w-[372px]">
        <p className="flex items-center justify-between px-4.5 py-3.5 md:pl-13.5">
          <b className="font-semibold">Bookings</b>
          <span className="text-sm text-muted-foreground">Sat, 19 Dec</span>
        </p>
        {BOOKINGS.map((b) => (
          <div
            key={b.name}
            className={cn(
              'flex items-center justify-between gap-3 border-t px-4.5 py-3 md:pl-13.5',
              b.isNew &&
                'bg-accent motion-safe:animate-in motion-safe:delay-[2200ms] motion-safe:duration-450 motion-safe:fill-mode-both motion-safe:fade-in-0 motion-safe:slide-in-from-left-7',
            )}
          >
            <span className="min-w-0">
              <b className="block font-semibold">{b.name}</b>
              <span className="text-sm text-muted-foreground">{b.trip}</span>
            </span>
            <span
              className={cn(
                'shrink-0 rounded-sm px-2.5 py-0.5 text-sm font-semibold',
                b.paid ? 'bg-success/15 text-success-text' : 'bg-muted text-muted-foreground',
              )}
            >
              {b.paid ? 'Deposit paid' : 'Pays on the day'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
