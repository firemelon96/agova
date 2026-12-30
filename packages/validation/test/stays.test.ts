import { describe, expect, it } from 'vitest';
import {
  CLOSE_NIGHTS_MAX,
  closeNightsFormSchema,
  createStayBookingRequestSchema,
  emptyStayBookingForm,
  nightsBetween,
  roomOutageFormSchema,
  stayAvailabilityQuerySchema,
  stayBookingFormSchema,
} from '../src';

const KEY = '0190a000-0000-7000-8000-0000000000aa';
const SERVICE = '0190a000-0000-7000-8000-000000000003';

function messages(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((i) => i.message) ?? [];
}

const form = {
  ...emptyStayBookingForm(KEY, SERVICE),
  checkIn: '2026-12-30',
  checkOut: '2027-01-02',
  rooms: '2',
  adults: '3',
  children: '1',
  source: 'WALK_IN',
  guestName: 'Ana Reyes',
  guestPhone: '0917 123 4567',
  guestEmail: ' Ana@Example.test ',
};

describe('nights', () => {
  it('counts from check-in to check-out, across a year end', () => {
    expect(nightsBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(nightsBetween('2026-12-30', '2026-12-30')).toBe(0);
  });

  it('needs at least one night and at most a year', () => {
    const query = (checkIn: string, checkOut: string) =>
      messages(stayAvailabilityQuerySchema.safeParse({ checkIn, checkOut }));
    expect(query('2026-12-30', '2026-12-31')).toEqual([]);
    expect(query('2026-12-30', '2026-12-30')).toEqual(['Check-out is after check-in.']);
    expect(query('2026-12-30', '2026-12-29')).toEqual(['Check-out is after check-in.']);
    expect(query('2026-01-01', '2027-01-01')).toEqual([]);
    expect(query('2026-01-01', '2027-01-02')).toEqual(['Use at most 365 nights.']);
  });
});

describe('the New booking form for a room', () => {
  it('gives the request to send', () => {
    expect(stayBookingFormSchema.parse(form)).toEqual({
      idempotencyKey: KEY,
      serviceId: SERVICE,
      checkIn: '2026-12-30',
      checkOut: '2027-01-02',
      rooms: 2,
      adults: 3,
      children: 1,
      source: 'WALK_IN',
      sourceNote: '',
      guest: { name: 'Ana Reyes', phone: '0917 123 4567', email: 'ana@example.test' },
      notes: '',
    });
  });

  it('leaves out an empty email', () => {
    const sent = stayBookingFormSchema.parse({ ...form, guestEmail: '' });
    expect(sent.guest).toEqual({ name: 'Ana Reyes', phone: '0917 123 4567' });
  });

  it('says what is missing when empty', () => {
    const said = messages(stayBookingFormSchema.safeParse(emptyStayBookingForm(KEY)));
    expect(said).toEqual(
      expect.arrayContaining([
        'Pick a room.',
        'Pick the check-in date.',
        'Pick the check-out date.',
        'Pick where the booking came from.',
      ]),
    );
  });

  it('needs an adult and a room', () => {
    expect(messages(stayBookingFormSchema.safeParse({ ...form, adults: '0' }))).toEqual([
      'Add at least one adult.',
    ]);
    expect(messages(stayBookingFormSchema.safeParse({ ...form, rooms: '0' }))).toEqual([
      'Book at least 1.',
    ]);
  });

  it('refuses a booking from a guest’s own source', () => {
    const { source: _, ...rest } = stayBookingFormSchema.parse(form);
    expect(createStayBookingRequestSchema.safeParse({ ...rest, source: 'ONLINE' }).success).toBe(
      false,
    );
  });
});

describe('taking rooms out of use', () => {
  const values = {
    count: '1',
    firstNight: '2026-12-30',
    lastNight: '2026-12-30',
    note: ' Aircon ',
  };

  it('sends the first and last night, one night when they are the same', () => {
    expect(roomOutageFormSchema(3).parse(values)).toEqual({
      count: 1,
      startDate: '2026-12-30',
      lastDate: '2026-12-30',
      note: 'Aircon',
    });
  });

  it('refuses more rooms than there are, and nights in the wrong order', () => {
    expect(messages(roomOutageFormSchema(3).safeParse({ ...values, count: '4' }))).toEqual([
      'You have 3.',
    ]);
    expect(
      messages(roomOutageFormSchema(3).safeParse({ ...values, lastNight: '2026-12-29' })),
    ).toEqual(['The last night is on or after the first.']);
  });
});

describe('closing nights', () => {
  const close = (firstNight: string, lastNight: string) =>
    messages(closeNightsFormSchema.safeParse({ firstNight, lastNight, note: '' }));

  it('takes one night up to the limit', () => {
    expect(CLOSE_NIGHTS_MAX).toBe(62);
    expect(close('2026-12-30', '2026-12-30')).toEqual([]);
    expect(close('2026-12-01', '2027-01-31')).toEqual([]);
    expect(close('2026-12-01', '2027-02-01')).toEqual(['Close at most 62 nights at once.']);
    expect(close('2026-12-30', '2026-12-29')).toEqual(['The last night is on or after the first.']);
  });
});
