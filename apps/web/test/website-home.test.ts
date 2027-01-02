import type { PublicDeparture, PublicService } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  adultsParam,
  homePictures,
  introSentence,
  knownSeats,
  longDay,
  nextFreeDay,
  paymentLine,
  runsOn,
  seeToursText,
  shortDay,
  suggestedDay,
  tripOnDay,
  type SearchTrip,
} from '../src/lib/website-home';

const photo = (id: string) => ({ id, url: `https://media.test/i/${id}`, width: 800, height: 600 });
const trip = (over: object) =>
  ({ name: 'Trip', photos: [], video: null, featured: false, ...over }) as unknown as PublicService;
const ids = (pictures: ReturnType<typeof homePictures>) =>
  [pictures?.main, ...(pictures?.side ?? [])].map((p) => p?.image.id);

describe('the day to suggest', () => {
  // 3 January 2027 is a Sunday.
  const daily = { operatingWeekdays: [1, 2, 3, 4, 5, 6, 7], closedDates: [] };
  const fridays = { operatingWeekdays: [5], closedDates: ['2027-01-08'] };

  it('is tomorrow when a trip runs then', () => {
    expect(suggestedDay([fridays, daily], '2027-01-03')).toBe('2027-01-04');
  });
  it('skips days no trip runs and closed dates', () => {
    expect(runsOn(fridays, '2027-01-08')).toBe(false);
    expect(suggestedDay([fridays], '2027-01-03')).toBe('2027-01-15');
  });
  it('is tomorrow when nothing runs soon', () => {
    expect(suggestedDay([{ operatingWeekdays: [], closedDates: [] }], '2027-01-31')).toBe(
      '2027-02-01',
    );
  });
  it('is written short', () => {
    expect(shortDay('2027-01-16')).toBe('Sat 16 Jan');
  });
});

describe('the words under the headline', () => {
  it('name each activity once', () => {
    expect(
      introSentence('El Nido Tours', [
        { activity: 'ISLAND_HOPPING' },
        { activity: 'DIVING' },
        { activity: 'ISLAND_HOPPING' },
        { activity: null },
      ]),
    ).toBe('El Nido Tours offers island hopping and diving.');
    expect(introSentence('El Nido Tours', [{ activity: null }])).toBeNull();
  });
  it('say how to pay only when it is true of every trip booked online', () => {
    const online = (depositPercent: number | null) => ({ bookableOnline: true, depositPercent });
    expect(paymentLine([online(30), online(50)])).toBe(
      'Pay a deposit online and the rest on the day.',
    );
    expect(paymentLine([online(null)])).toBe('Book online and pay on the day.');
    expect(paymentLine([online(30), online(null)])).toBeNull();
    expect(paymentLine([online(100)])).toBeNull();
    expect(paymentLine([{ bookableOnline: false, depositPercent: 30 }])).toBeNull();
  });
});

describe('the pictures at the top', () => {
  const plain = trip({ name: 'Plain', photos: [photo('p1'), photo('p2')] });

  it("lead with the featured trip's photo, then the cover", () => {
    const featured = trip({ name: 'Dive', featured: true, photos: [photo('f1'), photo('f2')] });
    const pictures = homePictures([plain, featured], photo('cover'));
    expect(pictures?.featured).toBe(featured);
    expect(ids(pictures)).toEqual(['f1', 'cover', 'f2']);
  });
  it('leave the large place to the featured video', () => {
    const featured = trip({ featured: true, photos: [photo('f1')], video: {} });
    const pictures = homePictures([plain, featured], null);
    expect(pictures?.featured).toBe(featured);
    expect(ids(pictures)).toEqual([undefined, 'f1', 'p1']);
  });
  it('show the cover, unlabelled, without a featured trip that has a picture', () => {
    const pictures = homePictures([plain, trip({ featured: true })], photo('cover'));
    expect(pictures?.featured).toBeNull();
    expect(ids(pictures)).toEqual(['cover', 'p1']);
  });
  it("fall back to the trips' photos, and are left out without any", () => {
    expect(ids(homePictures([plain], null))).toEqual(['p1']);
    expect(homePictures([trip({})], null)).toBeNull();
  });
});

describe('the trips on a day', () => {
  const tour = (over: object = {}) =>
    ({
      id: 'a',
      name: 'Tour A',
      joinerEnabled: true,
      bookableOnline: true,
      adultPrice: 180_000,
      childPrice: null,
      infantPrice: null,
      privatePrice: null,
      privateTiers: [],
      fees: [],
      ...over,
    }) as unknown as SearchTrip;
  const start = (localDate: string, localTime: string, seatsLeft: number, over: object = {}) =>
    ({
      id: `${localDate}-${localTime}`,
      serviceId: 'a',
      localDate,
      localTime,
      seatsLeft,
      onlineSeatsLeft: seatsLeft,
      privateAvailable: false,
      privateOnline: false,
      closed: false,
      ...over,
    }) as unknown as PublicDeparture;
  const week = { from: '2027-01-16', to: '2027-01-22' };
  const known = (...departures: PublicDeparture[]) =>
    knownSeats(week, { departures, truncated: false });
  const SAT = '2027-01-16';

  it('are free when one start has room, at the price for the whole group', () => {
    const seats = known(start(SAT, '08:00', 11), start(SAT, '09:30', 2), start(SAT, '13:00', 0));
    const onDay = tripOnDay(tour(), seats, SAT, 3);
    expect(onDay.free).toBe(true);
    expect(onDay.says).toBe('Room for 3.');
    expect(onDay.starts.map((s) => [s.label, s.fits])).toEqual([
      ['08:00, 11 left', true],
      ['09:30, 2 left', false],
      ['13:00, full', false],
    ]);
    expect(onDay.total).toEqual({ amount: 540_000, feesOnDay: false });
  });

  it('count fees paid on the day in the price', () => {
    const fees = [{ name: 'Eco fee', amount: 40_000, collection: 'PAY_ON_DAY' }];
    expect(tripOnDay(tour({ fees }), known(start(SAT, '08:00', 5)), SAT, 2).total).toEqual({
      amount: 440_000,
      feesOnDay: true,
    });
  });

  it('say why a day does not work', () => {
    const says = (trip: SearchTrip, adults: number, ...d: PublicDeparture[]) => {
      const onDay = tripOnDay(trip, known(...d), SAT, adults);
      expect(onDay.free).toBe(false);
      expect(onDay.total).toBeNull();
      return onDay.says;
    };
    expect(says(tour(), 2)).toBe('No trip on Sat 16 Jan.');
    expect(says(tour(), 2, start(SAT, '08:00', 0, { closed: true }))).toBe(
      'No trip on Sat 16 Jan.',
    );
    expect(says(tour(), 2, start(SAT, '08:00', 0))).toBe('Full on Sat 16 Jan.');
    expect(says(tour(), 2, start(SAT, '08:00', 1))).toBe('Only 1 seat left.');
    // Unpaid holds take at most half of a departure (ADR-0005).
    expect(says(tour(), 4, start(SAT, '08:00', 9, { onlineSeatsLeft: 3 }))).toBe(
      'Only 3 seats can be booked online right now.',
    );
    expect(says(tour(), 4, start(SAT, '08:00', 9, { onlineSeatsLeft: 0 }))).toBe(
      'Contact us to book this day.',
    );
  });

  it('follow the private rules on a private-only tour', () => {
    const only = tour({
      joinerEnabled: false,
      adultPrice: null,
      privateTiers: [{ upTo: 4, amount: 800_000 }],
    });
    const open = { privateAvailable: true, privateOnline: true };
    const free = tripOnDay(only, known(start(SAT, '08:00', 10, open)), SAT, 4);
    expect(free).toMatchObject({ free: true, says: 'Free for your group.' });
    expect(free.starts[0]?.label).toBe('08:00, free');
    expect(free.total?.amount).toBe(800_000);
    const says = (adults: number, over: object) =>
      tripOnDay(only, known(start(SAT, '08:00', 10, over)), SAT, adults).says;
    expect(says(2, {})).toBe('Taken on Sat 16 Jan.');
    expect(says(12, open)).toBe('Takes groups of up to 10.');
    // No rate for this size, or a private trip only the business can book.
    expect(says(5, open)).toBe('Contact us to book this for your group.');
    expect(says(2, { privateAvailable: true })).toBe('Contact us to book this for your group.');
  });

  it('offer the next day with room, only among the days known', () => {
    const departures = [
      start(SAT, '08:00', 0),
      start('2027-01-17', '08:00', 1),
      start('2027-01-19', '08:00', 6),
    ];
    expect(nextFreeDay(tour(), known(...departures), SAT, 2)).toBe('2027-01-19');
    expect(nextFreeDay(tour(), known(...departures), SAT, 7)).toBeNull();
    expect(nextFreeDay(tour({ bookableOnline: false }), known(...departures), SAT, 1)).toBeNull();
    // A cut-off answer may miss starts on its last day.
    const cut = knownSeats(week, { departures, truncated: true });
    expect(cut.to).toBe('2027-01-18');
    expect(nextFreeDay(tour(), cut, SAT, 2)).toBeNull();
  });

  it('never come free when the business cannot take the booking online', () => {
    const offline = tour({ bookableOnline: false });
    expect(tripOnDay(offline, known(start(SAT, '08:00', 9)), SAT, 2).free).toBe(false);
  });

  it('are counted on the button', () => {
    expect(seeToursText(null, SAT)).toBe('See tours for Sat 16 Jan');
    expect(seeToursText(1, SAT)).toBe('See 1 tour free');
    expect(seeToursText(4, SAT)).toBe('See 4 tours free');
    expect(seeToursText(0, SAT)).toBe('See the next free days');
    expect(longDay(SAT)).toBe('Saturday 16 Jan');
  });
});

describe('the adults in the address', () => {
  it('are read only as 1 to 20', () => {
    expect(adultsParam('3')).toBe(3);
    for (const bad of ['0', '21', '-1', '2.5', 'x', '', undefined, ['2']]) {
      expect(adultsParam(bad)).toBeNull();
    }
  });
});
