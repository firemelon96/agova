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
import { serviceListHref, type ServiceListFilters } from '@/lib/service-list';

type Key = Exclude<keyof ServiceListFilters, 'q'>;

const MENUS: { key: Key; label: string; options: [string, string][] }[] = [
  {
    key: 'type',
    label: 'Type',
    options: [
      ['all', 'All types'],
      ['day', 'Day tour'],
      ['package', 'Package tour'],
      ['transfer', 'Transfer'],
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
  {
    key: 'booking',
    label: 'Booking',
    options: [
      ['all', 'Instant and on request'],
      ['instant', 'Instant'],
      ['request', 'On request'],
    ],
  },
  {
    key: 'status',
    label: 'Status',
    options: [
      ['all', 'All statuses'],
      ['published', 'Published'],
      ['draft', 'Draft'],
      ['archived', 'Archived'],
    ],
  },
];

/**
 * The Services table's filters (wireframes canvas, "Services" board). A change opens the first
 * page with the filter in the address, so it can be shared and survives a refresh.
 */
export function ServiceFilters({ base, filters }: { base: string; filters: ServiceListFilters }) {
  const router = useRouter();
  return (
    <>
      {MENUS.map(({ key, label, options }) => (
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
