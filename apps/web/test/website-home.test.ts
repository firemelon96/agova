import type { PublicService } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  homePictures,
  introSentence,
  paymentLine,
  runsOn,
  shortDay,
  suggestedDay,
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
