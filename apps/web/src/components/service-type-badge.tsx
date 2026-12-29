import type { ServiceKind } from '@agova/validation';
import { BedDouble, Bus, KeyRound, Map as MapIcon, type LucideIcon } from 'lucide-react';
import { serviceTypeOf } from '@/lib/service-types';
import { cn } from '@/lib/utils';

const ICON: Record<ServiceKind, LucideIcon> = {
  TOUR: MapIcon,
  TRANSFER: Bus,
  RENTAL: KeyRound,
  ACCOMMODATION: BedDouble,
};

/**
 * A service type's icon (Services by type board): a map for a tour, a van for a transfer, a key
 * for a rental, a bed for accommodation.
 */
export function ServiceTypeIcon({ kind, className }: { kind: ServiceKind; className?: string }) {
  const Icon = ICON[kind];
  return <Icon aria-hidden="true" className={cn('size-4 shrink-0', className)} />;
}

const TONE: Record<ServiceKind, string> = {
  TOUR: 'border-tour-border bg-tour-subtle text-tour-text',
  TRANSFER: 'border-transfer-border bg-transfer-subtle text-transfer-text',
  RENTAL: 'border-rental-border bg-rental-subtle text-rental-text',
  ACCOMMODATION: 'border-stay-border bg-stay-subtle text-stay-text',
};

/** A service's type as a badge with its icon and colour: "Tour" or "Transfer". */
export function ServiceTypeBadge({ kind }: { kind: ServiceKind }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-xs font-medium whitespace-nowrap',
        TONE[kind],
      )}
    >
      <ServiceTypeIcon kind={kind} className="size-3.5" />
      {serviceTypeOf(kind).name}
    </span>
  );
}

/** A type's icon in a coloured square, as the New service and New booking menus show it. */
export function ServiceTypeTile({ kind }: { kind: ServiceKind }) {
  return (
    <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg border', TONE[kind])}>
      <ServiceTypeIcon kind={kind} className="text-current" />
    </span>
  );
}
