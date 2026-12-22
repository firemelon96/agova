import { describe, expect, it } from 'vitest';
import {
  BOOKING_PLACE_MAX_LENGTH,
  createBookingRequestSchema,
  updateBookingRequestSchema,
} from '../src/bookings';
import { guestBookingRequestSchema } from '../src/public';

// Pick-up and drop-off on transfer bookings (ADR-0020 decisions 4 and 6). Whether a booking
// needs them (a transfer) or may not have them (a tour) is the API's check.

const departureId = '019a0000-0000-7000-8000-0000000000d1';
const idempotencyKey = '019a0000-0000-7000-8000-0000000000a1';
const guest = { name: 'Ana Reyes', phone: '0917 123 4567' };

const staff = (extra: object) =>
  createBookingRequestSchema.safeParse({
    idempotencyKey,
    departureId,
    adults: 2,
    source: 'PHONE',
    guest,
    ...extra,
  });
const online = (extra: object) =>
  guestBookingRequestSchema.safeParse({ idempotencyKey, departureId, adults: 2, guest, ...extra });

describe('pick-up and drop-off on a new booking', () => {
  it('are optional in the request and trimmed', () => {
    const plain = staff({}).data;
    expect(plain).not.toHaveProperty('pickupPlace');
    expect(plain).not.toHaveProperty('dropoffPlace');
    expect(
      online({ pickupPlace: ' Hotel Centro, Rizal Avenue ', dropoffPlace: 'Cadlao Resort' }).data,
    ).toMatchObject({ pickupPlace: 'Hotel Centro, Rizal Avenue', dropoffPlace: 'Cadlao Resort' });
  });

  it('refuse a blank place, a line break, invisible formatting and a long place', () => {
    for (const place of [
      '   ',
      'Hotel\nCentro',
      'Hotel‮Centro',
      'x'.repeat(BOOKING_PLACE_MAX_LENGTH + 1),
    ]) {
      expect(staff({ pickupPlace: place }).success, JSON.stringify(place)).toBe(false);
      expect(online({ pickupPlace: place }).success, JSON.stringify(place)).toBe(false);
      expect(online({ pickupPlace: 'Hotel', dropoffPlace: place }).success).toBe(false);
    }
    expect(online({ pickupPlace: 'x'.repeat(BOOKING_PLACE_MAX_LENGTH) }).success).toBe(true);
  });
});

describe('pick-up and drop-off when staff edit a booking', () => {
  const edit = { guest: { ...guest, email: null }, sourceNote: '', notes: '' };

  it('leave them unchanged when left out, and remove a drop-off with null', () => {
    expect(updateBookingRequestSchema.parse(edit)).not.toHaveProperty('pickupPlace');
    expect(
      updateBookingRequestSchema.parse({
        ...edit,
        pickupPlace: 'Hotel Centro',
        dropoffPlace: null,
      }),
    ).toMatchObject({ pickupPlace: 'Hotel Centro', dropoffPlace: null });
  });

  it('never remove the pick-up', () => {
    expect(updateBookingRequestSchema.safeParse({ ...edit, pickupPlace: null }).success).toBe(
      false,
    );
    expect(updateBookingRequestSchema.safeParse({ ...edit, pickupPlace: '' }).success).toBe(false);
  });
});
