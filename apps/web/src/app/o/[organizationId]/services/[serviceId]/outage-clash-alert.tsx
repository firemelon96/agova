'use client';

import type { RentalOutageClash } from '@agova/validation';
import { TextLink } from '@/components/text-link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { clashAdvice, type ClashWords } from '@/lib/rental-outages';

/** The refusal is long, and may open under the dialog's edge. */
const showRefusal = (alert: HTMLDivElement | null) => alert?.scrollIntoView({ block: 'nearest' });

/**
 * Why items or rooms can't go out of use: the bookings in the way, and what staff can do instead
 * (board OutOfUseClash).
 */
export function OutageClashAlert({
  clash,
  words,
  bookingsHref,
  onLastDate,
}: {
  clash: RentalOutageClash;
  words: ClashWords;
  bookingsHref: string;
  /** Takes the last day that would work. */
  onLastDate: (date: string) => void;
}) {
  return (
    <Alert variant="destructive" data-testid="outage-clash" ref={showRefusal}>
      <AlertDescription className="min-w-0 grid-cols-[minmax(0,1fr)] justify-items-stretch gap-2">
        <p>
          <strong className="font-semibold">{words.headline(clash)}</strong> Nothing was changed.{' '}
          {clash.bookingCount === 0
            ? 'The others are out of use then.'
            : clash.bookingCount === 1
              ? 'This booking is in the way:'
              : 'These bookings are in the way:'}
        </p>
        {clash.bookings.length > 0 && (
          <ul className="divide-y divide-destructive/30 border-t border-destructive/30">
            {clash.bookings.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 py-2">
                <span className="grid min-w-0 text-foreground">
                  <span className="font-medium break-words">{b.guestName}</span>
                  <span className="text-xs">{words.booking(b)}</span>
                </span>
                {/* A new tab, so what was typed here stays. */}
                <TextLink
                  href={`${bookingsHref}/${b.id}`}
                  target="_blank"
                  rel="noopener"
                  aria-label={`Open booking of ${b.guestName} in a new tab`}
                  className="shrink-0 underline max-sm:py-3"
                >
                  Open booking
                </TextLink>
              </li>
            ))}
          </ul>
        )}
        {clash.bookingCount > clash.bookings.length && (
          <p>And {clash.bookingCount - clash.bookings.length} more.</p>
        )}
        <p className="text-foreground">{clashAdvice(clash)}</p>
        {clash.lastDate !== null && (
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-9 justify-self-start whitespace-normal text-foreground max-sm:min-h-11"
            onClick={() => clash.lastDate !== null && onLastDate(clash.lastDate)}
          >
            {words.lastDate(clash.lastDate)}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
