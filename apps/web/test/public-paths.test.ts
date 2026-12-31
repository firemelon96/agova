import { describe, expect, it } from 'vitest';
import { bookingLinkPath } from '../src/lib/booking-link';
import { bookButtonSnippet, canonicalMetadata, homeOf, publicBase } from '../src/lib/public-paths';

// The hosted pages and the booking widget's pages (ADR-0006).
describe('publicBase', () => {
  it('puts the widget’s pages under /embed', () => {
    expect(publicBase('el-nido-tours', 'page')).toBe('/b/el-nido-tours');
    expect(publicBase('el-nido-tours', 'embed')).toBe('/embed/b/el-nido-tours');
  });

  it('puts the pages at the top of the business’s own domain', () => {
    expect(publicBase('shop', 'page', true)).toBe('');
    expect(publicBase('shop', 'embed', true)).toBe('/embed/b/shop');
    expect(homeOf('')).toBe('/');
    expect(homeOf('/b/shop')).toBe('/b/shop');
    expect(bookingLinkPath('shop', 'ABCD2345', 'tok', 'page', true)).toBe(
      '/bookings/ABCD2345?t=tok',
    );
  });
});

describe('bookingLinkPath', () => {
  it('keeps the guest in the channel they booked in', () => {
    expect(bookingLinkPath('shop', 'ABCD2345', 'tok', 'page')).toBe(
      '/b/shop/bookings/ABCD2345?t=tok',
    );
    expect(bookingLinkPath('shop', 'ABCD2345', 'tok', 'embed')).toBe(
      '/embed/b/shop/bookings/ABCD2345?t=tok',
    );
    expect(bookingLinkPath('shop', 'ABCD2345', 'a b')).toBe('/b/shop/bookings/ABCD2345?t=a+b');
  });
});

describe('bookButtonSnippet', () => {
  it('loads the widget and keeps a plain link to the trip page', () => {
    const trip = 'https://app.kumpas.test/b/shop/services/0193f2c4-0000-7000-8000-000000000001';
    expect(bookButtonSnippet('https://app.kumpas.test', trip)).toBe(
      [
        '<script src="https://app.kumpas.test/embed.js" async></script>',
        `<a href="${trip}" target="_blank" data-kumpas-book>Book now</a>`,
      ].join('\n'),
    );
  });
});

describe('canonicalMetadata', () => {
  it('names the live domain for search engines, and nothing without one (ADR-0017)', () => {
    expect(canonicalMetadata(null, '/find')).toEqual({});
    expect(canonicalMetadata('www.elnido.example', '')).toEqual({
      alternates: { canonical: 'https://www.elnido.example/' },
    });
    expect(canonicalMetadata('elnido.example', '/services/x')).toEqual({
      alternates: { canonical: 'https://elnido.example/services/x' },
    });
  });
});
