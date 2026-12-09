import { describe, expect, it } from 'vitest';
import { contactHref, REQUEST_ACCESS_SUBJECT } from '../src/lib/contact';

describe('contactHref', () => {
  it('builds a mailto link with an encoded subject', () => {
    expect(contactHref('hello@example.com', REQUEST_ACCESS_SUBJECT)).toBe(
      'mailto:hello@example.com?subject=Request%20access%20to%20Kumpas',
    );
  });

  it('is null without an address', () => {
    expect(contactHref(undefined, REQUEST_ACCESS_SUBJECT)).toBeNull();
    expect(contactHref('', REQUEST_ACCESS_SUBJECT)).toBeNull();
  });
});
