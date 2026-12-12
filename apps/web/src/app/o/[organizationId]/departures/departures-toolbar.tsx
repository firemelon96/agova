'use client';

import { useRouter } from 'next/navigation';
import { DateRangeToolbar } from '@/components/date-range-toolbar';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const ALL_SERVICES = 'all';

export interface DeparturesToolbarProps {
  /** The departures page's path. */
  base: string;
  from: string;
  to: string;
  today: string;
  /** The earliest and latest dates the page accepts. */
  earliest: string;
  latest: string;
  /** The longest range, in days. */
  maxDays: number;
  services: { id: string; name: string }[];
  serviceId: string | null;
}

/** The departures page's dates and service. A change opens the page with it in the address. */
export function DeparturesToolbar({ services, serviceId, ...range }: DeparturesToolbarProps) {
  const router = useRouter();
  const { base, from, to } = range;
  return (
    <DateRangeToolbar {...range} params={serviceId ? { serviceId } : {}} name="departures">
      <div className="grid w-full gap-1.5 sm:w-auto">
        <Label htmlFor="departures-service">Service</Label>
        <Select
          value={serviceId ?? ALL_SERVICES}
          onValueChange={(value) => {
            const query = new URLSearchParams({ from, to });
            if (value !== ALL_SERVICES) query.set('serviceId', value);
            router.push(`${base}?${query}`, { scroll: false });
          }}
        >
          <SelectTrigger id="departures-service" className="w-full sm:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_SERVICES}>All services</SelectItem>
            {services.length > 0 && <SelectSeparator />}
            {services.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </DateRangeToolbar>
  );
}
