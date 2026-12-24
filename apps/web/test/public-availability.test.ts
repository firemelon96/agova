import { describe, expect, it } from 'vitest';
import {
  departureAvailability,
  departureOffer,
  groupTooLarge,
  partyTooLarge,
} from '../src/lib/public-availability';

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

describe('departureOffer (ADR-0014 decision 6)', () => {
  const free = {
    seatsLeft: 10,
    onlineSeatsLeft: 5,
    privateAvailable: true,
    privateOnline: true,
    closed: false,
  };
  const joiners = { joinerEnabled: true };
  const privateOnly = { joinerEnabled: false };

  it('offers shared seats and a private trip on an empty departure', () => {
    expect(departureOffer(joiners, free)).toEqual({
      label: '10 seats left · 5 can be booked online now · Private trip available',
      shared: true,
      private: true,
    });
  });

  it('mentions a private trip the business books, without offering it', () => {
    expect(departureOffer(joiners, { ...free, onlineSeatsLeft: 10, privateOnline: false })).toEqual(
      { label: '10 seats left · Private trip: contact the business', shared: true, private: false },
    );
  });

  it('says closed, offering nothing, on a departure a private package of the tour has (ADR-0014)', () => {
    const shut = {
      seatsLeft: 0,
      onlineSeatsLeft: 0,
      privateAvailable: false,
      privateOnline: false,
      closed: true,
    };
    const offered = { label: 'Closed', shared: false, private: false };
    expect(departureOffer(joiners, shut)).toEqual(offered);
    expect(departureOffer(privateOnly, shut)).toEqual(offered);
  });

  it('offers only shared seats once a seat is taken, and nothing when full', () => {
    const taken = {
      seatsLeft: 6,
      onlineSeatsLeft: 6,
      privateAvailable: false,
      privateOnline: false,
      closed: false,
    };
    expect(departureOffer(joiners, taken)).toEqual({
      label: '6 seats left',
      shared: true,
      private: false,
    });
    expect(departureOffer(joiners, { ...taken, seatsLeft: 0, onlineSeatsLeft: 0 })).toEqual({
      label: 'Full',
      shared: false,
      private: false,
    });
  });

  it('on a private-only tour, offers only the private trip', () => {
    expect(departureOffer(privateOnly, free)).toEqual({
      label: 'Private trip available',
      shared: false,
      private: true,
    });
    expect(departureOffer(privateOnly, { ...free, privateOnline: false })).toEqual({
      label: 'Private trip: contact the business',
      shared: false,
      private: false,
    });
    const closed = {
      seatsLeft: 0,
      onlineSeatsLeft: 0,
      privateAvailable: false,
      privateOnline: false,
      closed: false,
    };
    expect(departureOffer(privateOnly, closed)).toEqual({
      label: 'Not available',
      shared: false,
      private: false,
    });
  });
});

describe('groupTooLarge', () => {
  it('allows a group up to the departure’s seats', () => {
    expect(groupTooLarge({ seatsLeft: 8 }, 8, false)).toBeNull();
    expect(groupTooLarge({ seatsLeft: 8 }, 9, false)).toBe(
      'A private trip on this departure takes up to 8 guests.',
    );
    expect(groupTooLarge({ seatsLeft: 8 }, 9, true)).toBe(
      'The whole vehicle on this departure takes up to 8 guests.',
    );
  });
});
