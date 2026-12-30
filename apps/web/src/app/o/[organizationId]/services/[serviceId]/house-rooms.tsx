'use client';

import type { AccommodationSettings, HouseRoom } from '@agova/validation';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Notice } from '@/components/notice';
import { TextLink } from '@/components/text-link';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { houseRoomLine, shortMoney } from '@/lib/accommodation';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';

interface HouseRoomsProps {
  organizationId: string;
  serviceId: string;
  serviceName: string;
  currency: string;
  rooms: AccommodationSettings['houseRooms'];
  /** Rooms that could join it; null when they could not be loaded. */
  addable: { serviceId: string; name: string }[] | null;
  /** Owners and admins change them; staff see them. */
  canManage: boolean;
}

/**
 * The rooms an entire house is made of (ADR-0022 decision 14; HouseService board): each is its own
 * listing, and the house and its rooms are never sold for the same night.
 */
export function HouseRooms({
  organizationId,
  serviceId,
  serviceName,
  currency,
  rooms,
  addable,
  canManage,
}: HouseRoomsProps) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState('');
  const [removing, setRemoving] = useState<HouseRoom | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const services = `/o/${organizationId}/services`;
  const path =
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/services/${encodeURIComponent(serviceId)}/house-rooms` as const;

  async function save(request: () => Promise<Response>, done: string, close: () => void) {
    setSaving(true);
    setError(null);
    try {
      const res = await request();
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      notify.success(done);
      close();
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-labelledby="house-rooms"
      className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
      data-testid="house-rooms"
    >
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <div className="grid gap-1">
          <h2 id="house-rooms" className="text-base font-semibold">
            Also rented by the room
          </h2>
          <p className="text-sm text-muted-foreground">
            Each room is its own listing, with its own price and page.
          </p>
        </div>
        {canManage && (
          <Button
            variant="outline"
            className="shrink-0"
            onClick={() => {
              setPicked('');
              setError(null);
              setAdding(true);
            }}
          >
            <Plus aria-hidden /> Add a room
          </Button>
        )}
      </div>
      {rooms.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          None: the house is rented only whole.
          {canManage && ' Add every room of the house to rent them one by one too.'}
        </p>
      ) : (
        <ul className="divide-y border-t">
          {rooms.map((room) => (
            <li
              key={room.serviceId}
              className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
            >
              <span className="grid min-w-0 flex-[1_1_200px] gap-0.5">
                <span className="font-medium break-words">{room.name}</span>
                <span className="text-xs text-muted-foreground">{houseRoomLine(room)}</span>
              </span>
              <span className="tabular-nums">
                <span className="font-medium">{shortMoney(room.nightlyPrice, currency)}</span>{' '}
                <span className="text-muted-foreground">a night</span>
              </span>
              <span className="flex gap-2">
                <Button asChild variant="outline" size="sm">
                  <Link href={`${services}/${room.serviceId}`} aria-label={`Open ${room.name}`}>
                    Open
                  </Link>
                </Button>
                {canManage && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Remove ${room.name}`}
                    onClick={() => {
                      setError(null);
                      setRemoving(room);
                    }}
                  >
                    Remove
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {rooms.length > 0 && (
        <p className="rounded-lg bg-info-subtle px-3 py-2.5 text-sm text-info-text">
          <strong className="font-semibold">Nothing is sold twice.</strong> When the house is
          booked, its rooms close for those nights. When one room is booked or out of use, the house
          closes and the other rooms stay open. To take the house out of use, take out one of its
          rooms.
        </p>
      )}
      <Dialog open={adding} onOpenChange={(open) => !open && !saving && setAdding(false)}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>Add a room</DialogTitle>
            <DialogDescription>
              A listing that is a room in {serviceName}. All its rooms must be in the house.
            </DialogDescription>
          </DialogHeader>
          {addable === null ? (
            <Notice tone="error">
              We could not load your rooms right now. Please try again shortly.
            </Notice>
          ) : addable.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No other room to add.{' '}
              <TextLink href={`${services}/new?type=accommodation`}>
                Create the room’s own listing
              </TextLink>{' '}
              first, then add it here.
            </p>
          ) : (
            <Field>
              <FieldLabel htmlFor="house-room">Room</FieldLabel>
              <Select value={picked} onValueChange={setPicked}>
                <SelectTrigger id="house-room" className="w-full">
                  <SelectValue placeholder="Pick a room" />
                </SelectTrigger>
                <SelectContent>
                  {addable.map((room) => (
                    <SelectItem key={room.serviceId} value={room.serviceId}>
                      {room.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-sm text-muted-foreground">
                Stays already booked in this room are kept, and close the house on their nights.
              </p>
            </Field>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setAdding(false)}
            >
              Cancel
            </Button>
            {addable !== null && addable.length > 0 && (
              <Button
                type="button"
                disabled={saving || picked === ''}
                onClick={() =>
                  void save(
                    () => apiRequest(path, 'POST', { roomServiceId: picked }),
                    'Room added to the house.',
                    () => setAdding(false),
                  )
                }
              >
                {saving ? 'Please wait…' : 'Add room'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.name ?? 'this room'} from the house?`}
        description="It stays as its own listing with its bookings, but the house can then be booked on the same nights."
        confirmLabel="Remove room"
        pending={saving}
        onConfirm={() => {
          if (!removing) return;
          void save(
            () => apiRequest(`${path}/${removing.serviceId}`, 'DELETE'),
            'Room removed from the house.',
            () => setRemoving(null),
          );
        }}
        error={removing && error && <Notice tone="error">{error}</Notice>}
      />
    </section>
  );
}
