import { describe, expect, it } from 'vitest';
import { pageCount, pageItems, pageRange } from '../src/lib/pagination';

describe('pageCount', () => {
  it('rounds up, with at least one page', () => {
    expect(pageCount(0, 25)).toBe(1);
    expect(pageCount(25, 25)).toBe(1);
    expect(pageCount(26, 25)).toBe(2);
  });
});

describe('pageItems', () => {
  it('shows every page when there are few', () => {
    expect(pageItems(1, 1)).toEqual([1]);
    expect(pageItems(2, 4)).toEqual([1, 2, 3, 4]);
  });

  it('leaves gaps around the current page', () => {
    expect(pageItems(1, 10)).toEqual([1, 2, 'gap', 10]);
    expect(pageItems(5, 10)).toEqual([1, 'gap', 4, 5, 6, 'gap', 10]);
    expect(pageItems(10, 10)).toEqual([1, 'gap', 9, 10]);
  });

  it('shows a single left-out page instead of a gap', () => {
    expect(pageItems(4, 10)).toEqual([1, 2, 3, 4, 5, 'gap', 10]);
  });
});

describe('pageRange', () => {
  it('names the items on the page', () => {
    expect(pageRange(1, 25, 73)).toBe('1–25 of 73');
    expect(pageRange(3, 25, 73)).toBe('51–73 of 73');
    expect(pageRange(1, 25, 0)).toBe('0 of 0');
  });
});
