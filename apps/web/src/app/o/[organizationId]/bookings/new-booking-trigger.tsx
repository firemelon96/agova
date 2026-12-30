'use client';

import type { ServiceKind } from '@agova/validation';
import { ChevronDown, Plus } from 'lucide-react';
import { ServiceTypeTile } from '@/components/service-type-badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SERVICE_TYPES } from '@/lib/service-types';

/**
 * "New booking" (bookings by type, owner decision 2026-12-22): with more than one type and no
 * type tab open, it asks what is being booked (Tour, Transfer or Rental), like New service; otherwise
 * it starts at once, on the tab's type or the business's one type. `onPick` gets the type, or null
 * for every trip.
 */
export function NewBookingTrigger({
  kinds,
  kind,
  size = 'lg',
  className,
  label = 'New booking',
  variant,
  testId = 'new-booking',
  onPick,
}: {
  /** The types the business has, in the types' order. */
  kinds: readonly ServiceKind[];
  /** The type tab open, or null on All. */
  kind: ServiceKind | null;
  size?: 'sm' | 'default' | 'lg';
  /** Classes for the button, such as `w-full sm:w-auto` on the bookings page. */
  className?: string;
  label?: string;
  variant?: 'outline';
  testId?: string;
  onPick: (kind: ServiceKind | null) => void;
}) {
  if (kind !== null || kinds.length < 2) {
    return (
      <Button
        type="button"
        size={size}
        variant={variant}
        className={className}
        onClick={() => onPick(kind ?? (kinds.length === 1 ? kinds[0]! : null))}
        data-testid={testId}
      >
        <Plus aria-hidden /> {label}
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size={size}
          variant={variant}
          className={className}
          data-testid={testId}
        >
          <Plus aria-hidden /> {label}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          What are you booking?
        </DropdownMenuLabel>
        {SERVICE_TYPES.filter((t) => kinds.includes(t.kind)).map((t) => (
          <DropdownMenuItem
            key={t.kind}
            data-testid={`new-booking-${t.slug}`}
            className="items-start gap-3 py-2.5"
            onSelect={() => onPick(t.kind)}
          >
            <ServiceTypeTile kind={t.kind} />
            <span className="grid gap-0.5">
              <span className="font-semibold">{t.name}</span>
              <span className="text-xs text-muted-foreground">{t.bookingHint}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
