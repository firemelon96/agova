'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ScheduleTripsForm } from './schedule-trips-form';

/**
 * "Schedule trips" on a transfer's page: opens the schedule in a dialog over the page (owner
 * decision, 2026-12-24; ADR-0020 decision 3). Owners and admins only; the API checks again. It
 * stays open while the trips are being saved.
 */
export function ScheduleTripsDialog({
  route,
  size = 'default',
  ...form
}: {
  organizationId: string;
  serviceId: string;
  /** "Port Barton → El Nido". */
  route: string;
  defaultCapacity: number;
  today: string;
  timezone: string;
  size?: 'default' | 'sm';
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => (next || !saving) && setOpen(next)}>
      <DialogTrigger asChild>
        <Button size={size}>Schedule trips</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>Schedule trips</DialogTitle>
          <DialogDescription>{route}. Guests can book these once they are added.</DialogDescription>
        </DialogHeader>
        <ScheduleTripsForm {...form} onSaving={setSaving} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
