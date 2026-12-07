import { describe, expect, it } from 'vitest';
import { depositFor } from '../src/deposit';

describe('depositFor', () => {
  it.each([
    [150000, 30, 45000],
    [100001, 30, 30001],
    [333, 33, 110],
    [1, 1, 1],
    [99, 1, 1],
    [150000, 100, 150000],
    [1_000_000_000, 99, 990_000_000],
    [1_000_000_000, 100, 1_000_000_000],
  ])('%d at %d%% is %d (rounded up)', (price, percent, deposit) => {
    expect(depositFor(price, percent)).toBe(deposit);
  });

  it('is null without a deposit or a price', () => {
    expect(depositFor(150000, null)).toBeNull();
    expect(depositFor(0, 30)).toBeNull();
  });

  it('never exceeds the price and is at least 1', () => {
    for (const price of [1, 7, 99, 101, 12345]) {
      for (const percent of [1, 33, 50, 99, 100]) {
        const d = depositFor(price, percent)!;
        expect(d).toBeGreaterThanOrEqual(1);
        expect(d).toBeLessThanOrEqual(price);
        expect(d).toBe(Math.ceil((price * percent) / 100));
      }
    }
  });
});
