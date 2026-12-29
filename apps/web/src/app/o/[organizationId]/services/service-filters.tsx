'use client';

import { useRouter } from 'next/navigation';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { serviceListHref, type ServiceListFilters, type TypeTab } from '@/lib/service-list';

type Key = Exclude<keyof ServiceListFilters, 'q' | 'type'>;
type Menu = { key: Key; label: string; options: [string, string][] };

const STATUS: Menu = {
  key: 'status',
  label: 'Status',
  options: [
    ['all', 'All statuses'],
    ['published', 'Published'],
    ['draft', 'Draft'],
    ['archived', 'Archived'],
  ],
};
const BOOKING: Menu = {
  key: 'booking',
  label: 'Booking',
  options: [
    ['all', 'Instant and on request'],
    ['instant', 'Instant'],
    ['request', 'On request'],
  ],
};

// Each tab's own filters (Services by type board): All has the status only.
const MENUS: Record<TypeTab, Menu[]> = {
  all: [STATUS],
  tours: [
    {
      key: 'tour',
      label: 'Tour type',
      options: [
        ['all', 'Day and package'],
        ['day', 'Day tour'],
        ['package', 'Package tour'],
      ],
    },
    {
      key: 'who',
      label: 'Who can book',
      options: [
        ['all', 'Anyone'],
        ['joiners', 'Joiners'],
        ['private', 'Private groups only'],
        ['both', 'Joiners and private groups'],
      ],
    },
    BOOKING,
    STATUS,
  ],
  // A transfer's private trip is the whole vehicle (ADR-0020).
  transfers: [
    {
      key: 'who',
      label: 'How guests travel',
      options: [
        ['all', 'Any way'],
        ['joiners', 'Shared seats'],
        ['private', 'Whole vehicle only'],
        ['both', 'Shared seats and whole vehicle'],
      ],
    },
    BOOKING,
    STATUS,
  ],
  rentals: [
    {
      key: 'by',
      label: 'Rented by',
      options: [
        ['all', 'Hour or day'],
        ['hour', 'By the hour'],
        ['day', 'By the day'],
      ],
    },
    STATUS,
  ],
  accommodation: [STATUS],
};

/**
 * The Services table's filters for the tab shown. A change opens the first page with the filter
 * in the address, so it can be shared and survives a refresh.
 */
export function ServiceFilters({ base, filters }: { base: string; filters: ServiceListFilters }) {
  const router = useRouter();
  return (
    <>
      {MENUS[filters.type].map(({ key, label, options }) => (
        <div key={key} className="grid w-full gap-1.5 sm:w-auto">
          <Label htmlFor={`services-${key}`}>{label}</Label>
          <Select
            value={filters[key]}
            onValueChange={(value) =>
              router.push(serviceListHref(base, { ...filters, [key]: value }), { scroll: false })
            }
          >
            <SelectTrigger id={`services-${key}`} className="w-full sm:w-auto sm:min-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map(([value, text]) => (
                <SelectItem key={value} value={value}>
                  {text}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ))}
    </>
  );
}
