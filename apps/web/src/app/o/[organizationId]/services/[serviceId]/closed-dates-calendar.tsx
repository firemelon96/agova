'use client';

import type { ClosedDate } from '@agova/validation';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { formatLocalDate } from '@/lib/departures';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';

interface ClosedDatesCalendarProps {
  organizationId: string;
  serviceId: string;
  today: string;
  /** The last date shown: as far ahead as the closed dates were read. */
  last: string;
  operatingWeekdays: number[];
  closedDates: ClosedDate[];
}

const NOTE_MAX = 200;
const isoWeekday = (value: Date) => (value.getDay() === 0 ? 7 : value.getDay());

/**
 * Closes and reopens a tour's dates (ADR-0015 decisions 2 and 3): owners and admins pick a date on
 * the calendar. A date with bookings is not closed; the API says so.
 */
export function ClosedDatesCalendar({
  organizationId,
  serviceId,
  today,
  last,
  operatingWeekdays,
  closedDates,
}: ClosedDatesCalendarProps) {
  const router = useRouter();
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = new Map(closedDates.map((c) => [c.date, c]));
  const pickedClosed = picked !== null && closed.has(picked);
  const path = (date: string) =>
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/services/${encodeURIComponent(serviceId)}/closed-dates/${date}` as const;

  function pick(date: string) {
    setPicked(date);
    setNote('');
    setError(null);
  }

  async function confirm() {
    if (picked === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = pickedClosed
        ? await apiRequest(path(picked), 'DELETE')
        : await apiRequest(path(picked), 'PUT', { note });
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      notify.success(`${formatLocalDate(picked)} ${pickedClosed ? 'is open again' : 'is closed'}.`);
      setPicked(null);
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-start gap-6">
      <Calendar
        mode="multiple"
        selected={closedDates.map((c) => toPickerDate(c.date))}
        // Handled here, so only closed dates are marked: without onSelect the calendar marks each
        // day clicked by itself, and keeps it marked when the dialog is cancelled.
        onSelect={(_dates, day, modifiers) => {
          if (!modifiers.disabled) pick(fromPickerDate(day));
        }}
        defaultMonth={toPickerDate(today)}
        startMonth={toPickerDate(today)}
        endMonth={toPickerDate(last)}
        numberOfMonths={2}
        disabled={[
          { before: toPickerDate(today) },
          { after: toPickerDate(last) },
          (day: Date) => !operatingWeekdays.includes(isoWeekday(day)),
        ]}
        className="rounded-xl border"
      />
      {/* Beside the months (ServiceDetail board), or under them on a narrow screen. */}
      <div className="grid min-w-0 flex-[1_1_280px] gap-3">
        <p className="text-xs text-muted-foreground">
          Pick a date to close it, or a closed date (marked) to open it again. Days the tour does
          not run are greyed out. A date with bookings cannot be closed until they are cancelled.
        </p>
        <h3 className="text-sm font-semibold">Closed dates</h3>
        {closedDates.length === 0 ? (
          <p className="text-sm text-muted-foreground">None: open every day it runs.</p>
        ) : (
          <ul className="grid divide-y rounded-xl border text-sm" data-testid="closed-dates">
            {closedDates.map((c) => (
              <li key={c.date} className="flex items-center justify-between gap-3 p-3">
                <span className="min-w-0 break-words">
                  <span className="font-medium">{formatLocalDate(c.date)}</span>
                  {c.note && <span className="text-muted-foreground"> · {c.note}</span>}
                </span>
                <Button type="button" variant="outline" size="sm" onClick={() => pick(c.date)}>
                  Reopen
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Dialog open={picked !== null} onOpenChange={(open) => !busy && !open && setPicked(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pickedClosed ? 'Open this date again?' : 'Close this date?'}</DialogTitle>
            <DialogDescription>
              {picked &&
                (pickedClosed
                  ? `${formatLocalDate(picked)}: guests can book this tour again.`
                  : `${formatLocalDate(picked)}: guests and staff cannot book this tour. A date with bookings cannot be closed until they are cancelled.`)}
            </DialogDescription>
          </DialogHeader>
          {!pickedClosed && (
            <div className="grid gap-2">
              <Label htmlFor="closed-note">Note for staff (optional)</Label>
              <Input
                id="closed-note"
                value={note}
                maxLength={NOTE_MAX}
                placeholder="Typhoon"
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPicked(null)} disabled={busy}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void confirm()} disabled={busy}>
              {busy ? 'Please wait…' : pickedClosed ? 'Open date' : 'Close date'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
