import { describe, expect, it } from 'vitest';
import { departureAvailability, partyTooLarge } from '../src/lib/public-availability';

describe('departureAvailability', () => {
  it('says full, and offers no booking', () => {
    expect(departureAvailability({ seatsLeft: 0, onlineSeatsLeft: 0 })).toEqual({
      label: 'Full',
      bookable: false,
    });
  });

  it('shows the seats left when all of them can be booked online', () => {
    expect(departureAvailability({ seatsLeft: 1, onlineSeatsLeft: 1 })).toEqual({
      label: '1 seat left',
      bookable: true,
    });
  });

  it('says how many can be booked online when fewer can', () => {
    expect(departureAvailability({ seatsLeft: 8, onlineSeatsLeft: 3 })).toEqual({
      label: '8 seats left · 3 can be booked online now',
      bookable: true,
    });
  });

  it('sends guests to the business when none can be booked online', () => {
    expect(departureAvailability({ seatsLeft: 8, onlineSeatsLeft: 0 })).toEqual({
      label: '8 seats left · Contact the business to book',
      bookable: false,
    });
  });
});

describe('partyTooLarge', () => {
  it('accepts a party that fits online', () => {
    expect(partyTooLarge({ seatsLeft: 8, onlineSeatsLeft: 3 }, 3)).toBeNull();
  });

  it('names the online limit when it is the reason', () => {
    expect(partyTooLarge({ seatsLeft: 8, onlineSeatsLeft: 3 }, 4)).toBe(
      'Only 3 seats can be booked online right now. Book fewer guests or contact the business.',
    );
  });

  it('names the seats left when the departure is the limit', () => {
    expect(partyTooLarge({ seatsLeft: 1, onlineSeatsLeft: 1 }, 2)).toBe('Only 1 seat is left.');
  });
});
