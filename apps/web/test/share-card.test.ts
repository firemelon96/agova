import { describe, expect, it } from 'vitest';
import { businessShareCard, shareCardPath, titleFit, tripShareCard } from '../src/lib/share-card';

const dayTour = {
  name: 'Island hopping',
  tourType: 'DAY',
  durationMinutes: 480,
  durationDays: null,
  durationNights: null,
} as const;
const trip = (name: string, business = 'Island Tours') =>
  tripShareCard({ name: business }, { ...dayTour, name });

describe('the words on the card', () => {
  it('names the trip, its business and its length, without a price', () => {
    expect(trip('Island hopping')).toEqual({
      business: 'Island Tours',
      title: 'Island hopping',
      detail: 'Day tour · 8 h',
    });
    const packageTour = {
      ...dayTour,
      tourType: 'PACKAGE',
      durationDays: 3,
      durationNights: 2,
    } as const;
    expect(tripShareCard({ name: 'A' }, packageTour)?.detail).toBe(
      'Package tour · 3 days, 2 nights',
    );
  });

  it("shows the business's slogan, or a line of its own", () => {
    const card = (slogan: string | null) =>
      businessShareCard({ name: 'Island Tours', profile: { slogan } });
    expect(card('The sea, every day')).toEqual({
      business: null,
      title: 'Island Tours',
      detail: 'The sea, every day',
    });
    expect(card(null)?.detail).toBe('Trips you can book online');
    expect(card('海')?.detail).toBe('Trips you can book online');
  });

  it('drops emoji, keeps accents, and draws no name it would spoil', () => {
    expect(trip('🏝️ Señor’s  tour – A 🐠')?.title).toBe('Señor’s tour – A');
    expect(trip('Nin\u0303o tour')?.title).toBe('Niño tour');
    expect(trip('엘니도 tour')).toBeNull();
    expect(trip('🏝️')).toBeNull();
    expect(trip('Tour', '海 Tours')).toBeNull();
  });
});

it('gives changed words a new address', () => {
  const [a, b] = [trip('Tour A')!, trip('Tour B')!];
  expect(shareCardPath('/b/island-tours', a)).toMatch(
    /^\/b\/island-tours\/share-card\?v=[0-9a-f]{12}$/,
  );
  // On the business's own domain.
  expect(shareCardPath('', a, 'id')).toMatch(/^\/share-card\?trip=id&v=[0-9a-f]{12}$/);
  expect(shareCardPath('', a)).toBe(shareCardPath('', { ...a }));
  expect(shareCardPath('', a)).not.toBe(shareCardPath('', b));
});

it('makes long titles smaller', () => {
  expect(titleFit('Tour A').size).toBe(104);
  expect(titleFit('Island Hopping Tour A')).toEqual({ size: 76, lines: 2 });
  const long = titleFit('Puerto Princesa Underground River and City Tour with Lunch');
  expect(long.size).toBeLessThan(76);
  expect(titleFit('word '.repeat(40).trim())).toEqual({ size: 44, lines: 5 });
  expect(titleFit('x'.repeat(100)).size).toBe(44);
});
