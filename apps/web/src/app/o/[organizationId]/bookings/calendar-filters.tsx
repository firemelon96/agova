'use client';

import type { BookingStatus } from '@agova/validation';
import { useRouter } from 'next/navigation';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { bookingStatusLabel } from '@/lib/bookings';
import type { StatusFilter } from '@/lib/calendar';

const STATUSES: BookingStatus[] = [
  'PENDING',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
  'EXPIRED',
];
const ALL_SERVICES = 'all';

function statusFilterLabel(status: StatusFilter): string {
  if (status === 'active') return 'Active (pending, confirmed)';
  return status === 'all' ? 'All statuses' : bookingStatusLabel(status);
}

/**
 * The calendar's service and status filters (Current app board, Bookings: month: each label beside its select). A change
 * opens the same month or week with the filter in the address, so it can be shared and survives a
 * refresh; the page reads the bookings again.
 */
export function CalendarFilters({
  base,
  params,
  services,
  serviceId,
  status,
  statusMenu = true,
}: {
  /** The bookings page's path. */
  base: string;
  /** The view and its month or date, kept on every change. */
  params: Record<string, string>;
  services: { id: string; name: string }[];
  serviceId: string | null;
  /** Kept in the address for the List even where the menu is not shown. */
  status: StatusFilter;
  /** Month and Week by type show what runs, so they have no status menu (2026-12-22). */
  statusMenu?: boolean;
}) {
  const router = useRouter();
  function open(next: { service: string | null; status: StatusFilter }) {
    const query = new URLSearchParams(params);
    if (next.service) query.set('service', next.service);
    if (next.status !== 'active') query.set('status', next.status);
    router.push(`${base}?${query}`, { scroll: false });
  }

  // The selects are given their text: Radix fills it in only in the browser, and the filters growing
  // then moved the bookings under a click already on its way.
  const serviceName = services.find((s) => s.id === serviceId)?.name;
  return (
    <div
      className="flex w-full flex-wrap items-center gap-2 sm:w-auto"
      data-testid="calendar-filters"
    >
      <div className="flex w-full items-center gap-1.5 sm:w-auto">
        <Label htmlFor="calendar-service" className="text-[13px] font-normal text-muted-foreground">
          Service
        </Label>
        <Select
          value={serviceId ?? ALL_SERVICES}
          onValueChange={(value) =>
            open({ service: value === ALL_SERVICES ? null : value, status })
          }
        >
          <SelectTrigger
            id="calendar-service"
            className="w-full bg-card font-medium sm:w-auto sm:min-w-36"
          >
            <SelectValue>{serviceId ? serviceName : 'All services'}</SelectValue>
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
      {statusMenu && (
        <div className="flex w-full items-center gap-1.5 sm:w-auto">
          <Label
            htmlFor="calendar-status"
            className="text-[13px] font-normal text-muted-foreground"
          >
            Status
          </Label>
          <Select
            value={status}
            onValueChange={(value) => open({ service: serviceId, status: value as StatusFilter })}
          >
            <SelectTrigger id="calendar-status" className="w-full bg-card font-medium sm:w-auto">
              <SelectValue>{statusFilterLabel(status)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">{statusFilterLabel('active')}</SelectItem>
              <SelectItem value="all">{statusFilterLabel('all')}</SelectItem>
              <SelectSeparator />
              {STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {bookingStatusLabel(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}
