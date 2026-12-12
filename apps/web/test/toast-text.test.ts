import { describe, expect, it } from 'vitest';
import { toastText } from '../src/lib/toast-text';

describe('toastText', () => {
  it('makes a one-sentence message the title, without its full stop', () => {
    expect(toastText('Payment recorded.')).toEqual({ title: 'Payment recorded' });
    expect(toastText('Fees saved')).toEqual({ title: 'Fees saved' });
  });

  it('puts the sentences after the first in the body', () => {
    expect(
      toastText('PayMongo disconnected. Services with a deposit can no longer be booked online.'),
    ).toEqual({
      title: 'PayMongo disconnected',
      description: 'Services with a deposit can no longer be booked online.',
    });
    expect(toastText('3 departures added. 1 already scheduled.')).toEqual({
      title: '3 departures added',
      description: '1 already scheduled.',
    });
  });

  it('splits at a colon and capitalises the body', () => {
    expect(
      toastText('PayMongo connected in test mode: no real money moves. Connect live keys later.'),
    ).toEqual({
      title: 'PayMongo connected in test mode',
      description: 'No real money moves. Connect live keys later.',
    });
  });

  it('keeps a date with a comma whole and splits only at a sentence end', () => {
    expect(toastText('Tue, 15 Dec 2026 is closed.')).toEqual({
      title: 'Tue, 15 Dec 2026 is closed',
    });
    expect(toastText('Booking added. Reference LGYVTD6P.')).toEqual({
      title: 'Booking added',
      description: 'Reference LGYVTD6P.',
    });
  });
});
