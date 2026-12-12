import { EMPTY_ORGANIZATION_PROFILE } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  hasContactDetails,
  hasPolicies,
  linkSite,
  mailtoHref,
  safeHttpsUrl,
  telHref,
  whatsappHref,
} from '../src/lib/business-profile';

describe('safeHttpsUrl', () => {
  it('works in browsers without URL.parse (before Chrome 126 and Safari 18)', () => {
    const original = Object.getOwnPropertyDescriptor(URL, 'parse');
    // Removed for this test, as in an older browser.
    Reflect.deleteProperty(URL, 'parse');
    try {
      expect(safeHttpsUrl('https://islandtours.example/')?.href).toBe(
        'https://islandtours.example/',
      );
      expect(safeHttpsUrl('not a link')).toBeNull();
    } finally {
      if (original) Object.defineProperty(URL, 'parse', original);
    }
  });

  it('keeps plain https links', () => {
    expect(safeHttpsUrl('https://www.facebook.com/islandtours')?.href).toBe(
      'https://www.facebook.com/islandtours',
    );
  });

  it('never turns anything else into a link', () => {
    for (const bad of [
      null,
      '',
      'http://islandtours.example',
      'javascript:alert(1)',
      'data:text/html,x',
      'https://user:pass@islandtours.example',
      'not a link',
    ]) {
      expect(safeHttpsUrl(bad), String(bad)).toBeNull();
    }
  });
});

describe('linkSite', () => {
  it('names the site without www', () => {
    expect(linkSite(new URL('https://www.facebook.com/x'))).toBe('facebook.com');
    expect(linkSite(new URL('https://maps.app.goo.gl/abc'))).toBe('maps.app.goo.gl');
    expect(linkSite(new URL('https://xn--bcher-kva.example/'))).toBe('xn--bcher-kva.example');
  });
});

describe('phone links', () => {
  it('dials digits only, keeping a leading +', () => {
    expect(telHref('+63 917 123 4567')).toBe('tel:+639171234567');
    expect(telHref('(02) 8123-4567')).toBe('tel:0281234567');
  });

  it('opens WhatsApp only for international numbers', () => {
    expect(whatsappHref('+63 917 123 4567')).toBe('https://wa.me/639171234567');
    expect(whatsappHref('0917 123 4567')).toBeNull();
  });
});

describe('mailtoHref', () => {
  it('links a plain address only', () => {
    expect(mailtoHref('hello@island.example')).toBe('mailto:hello@island.example');
    for (const bad of [
      'hello@island.example?bcc=x@evil.example',
      'a@b.example&body=x',
      'a b@island.example',
      'a%40@island.example',
      'no-at-sign',
    ]) {
      expect(mailtoHref(bad), bad).toBeNull();
    }
  });
});

describe('what the page shows', () => {
  it('knows when there are contact details or policies', () => {
    expect(hasContactDetails(EMPTY_ORGANIZATION_PROFILE)).toBe(false);
    expect(hasPolicies(EMPTY_ORGANIZATION_PROFILE)).toBe(false);
    expect(hasContactDetails({ ...EMPTY_ORGANIZATION_PROFILE, viberPhone: '0917 123 4567' })).toBe(
      true,
    );
    expect(hasContactDetails({ ...EMPTY_ORGANIZATION_PROFILE, slogan: 'Hi' })).toBe(false);
    expect(hasPolicies({ ...EMPTY_ORGANIZATION_PROFILE, whatToBring: 'Water' })).toBe(true);
  });
});
