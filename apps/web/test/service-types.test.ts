import { describe, expect, it } from 'vitest';
import {
  SERVICE_TYPES,
  bookLinkLabel,
  coverButtonLabel,
  groupByType,
  serviceTypeOf,
} from '../src/lib/service-types';

// Services by type (owner decisions, 2026-12-22): only the types a business has, in one order.

const tour = (name: string) => ({ name, kind: 'TOUR' as const });
const transfer = (name: string) => ({ name, kind: 'TRANSFER' as const });

describe('groupByType', () => {
  it('groups in the types’ order, leaving out types with no services', () => {
    const groups = groupByType([transfer('Van'), tour('Tour A'), tour('Tour B')]);
    expect(groups.map((g) => g.type.plural)).toEqual(['Tours', 'Transfers']);
    expect(groups[0]?.services.map((s) => s.name)).toEqual(['Tour A', 'Tour B']);
    expect(groupByType([tour('Tour A')]).map((g) => g.type.slug)).toEqual(['tours']);
    expect(groupByType([])).toEqual([]);
  });

  it('names each type for addresses and anchors', () => {
    expect(SERVICE_TYPES.map((t) => t.slug)).toEqual(['tours', 'transfers']);
    expect(serviceTypeOf('TRANSFER').name).toBe('Transfer');
  });
});

describe('the website’s links to what can be booked', () => {
  it('names the one type a business has', () => {
    expect(bookLinkLabel([transfer('Van')])).toBe('Transfers');
    expect(coverButtonLabel([tour('Tour A')])).toBe('See tours and book');
  });

  it('says Book for several types, or none yet', () => {
    expect(bookLinkLabel([tour('Tour A'), transfer('Van')])).toBe('Book');
    expect(coverButtonLabel([tour('Tour A'), transfer('Van')])).toBe('See what to book');
    expect(bookLinkLabel([])).toBe('Book');
  });
});
