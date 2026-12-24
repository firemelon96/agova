import { BOOKING_HOLD_MINUTES } from '@agova/validation';
import type { HoldPlace } from '../bookings/bookings';
import { DomainError } from '../http';

/** Unpaid rental bookings one internet connection may have at a business at once. */
export const UNPAID_HOLDS_PER_CONNECTION = 5;
export const CONNECTION_HOLDS_MESSAGE =
  'Too many unpaid bookings were made from your internet connection. Pay for one of them, or try again in 15 minutes.';

/** Holds end within a minute or so of their time: remembered a little longer than they last. */
const REMEMBERED_MS = (BOOKING_HOLD_MINUTES + 5) * 60_000;
const MAX_KEYS = 50_000;

interface Entry {
  /** Null while the booking is being made. */
  bookingId: string | null;
  until: number;
}

/**
 * Limits the unpaid rental bookings of one connection (owner decision, 2026-12-24): a generous
 * number, since guests share hotel Wi-Fi and mobile networks. The connection is never stored with
 * a booking: which bookings it made is kept in this process's memory only, like the rate limits
 * (rate-limit.ts), and the database says which of them are still unpaid.
 */
export class ConnectionHolds {
  private readonly entries = new Map<string, Entry[]>();
  private nextSweep = 0;

  constructor(
    /** How many of these bookings still wait for their deposit. */
    private readonly countUnpaid: (bookingIds: string[]) => Promise<number>,
    private readonly now: () => number = Date.now,
    private readonly maxKeys: number = MAX_KEYS,
  ) {}

  /** Takes a place for a booking about to be made, or refuses it. */
  async reserve(key: string): Promise<HoldPlace> {
    this.sweep();
    const known = this.live(key).flatMap((e) => (e.bookingId === null ? [] : [e.bookingId]));
    const unpaid = known.length === 0 ? 0 : await this.countUnpaid(known);
    // From here on nothing waits, so bookings made at once cannot share a place. Those that took
    // one while the database answered count as unpaid.
    const current = this.live(key);
    const since = current.filter((e) => e.bookingId === null || !known.includes(e.bookingId));
    if (unpaid + since.length >= UNPAID_HOLDS_PER_CONNECTION) {
      throw new DomainError('CONFLICT', CONNECTION_HOLDS_MESSAGE);
    }
    const entry: Entry = { bookingId: null, until: this.now() + REMEMBERED_MS };
    if (!this.entries.has(key) && this.entries.size >= this.maxKeys) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
    this.entries.set(key, [...current, entry]);
    return {
      keep: (bookingId) => {
        entry.bookingId = bookingId;
      },
      release: () => {
        const left = (this.entries.get(key) ?? []).filter((e) => e !== entry);
        if (left.length > 0) this.entries.set(key, left);
        else this.entries.delete(key);
      },
    };
  }

  private live(key: string): Entry[] {
    return (this.entries.get(key) ?? []).filter((e) => e.until > this.now());
  }

  /** Forgets connections whose holds have all ended, at most once a minute. */
  private sweep(): void {
    if (this.now() < this.nextSweep) return;
    this.nextSweep = this.now() + 60_000;
    for (const key of this.entries.keys()) {
      if (this.live(key).length === 0) this.entries.delete(key);
    }
  }
}
