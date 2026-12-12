import { describe, expect, it } from 'vitest';
import {
  EMPTY_ORGANIZATION_PROFILE,
  looksLikeBrand,
  organizationProfileFormSchema,
  profileToFormValues,
  organizationProfileFieldsSchema,
  updateOrganizationProfileRequestSchema,
} from '../src/index';

// Public page settings (owner decision, 2026-12-08).
const parse = (fields: Record<string, unknown>) =>
  organizationProfileFieldsSchema.safeParse(fields);
const ok = (fields: Record<string, unknown>) => {
  const result = parse(fields);
  if (!result.success) throw new Error(JSON.stringify(result.error.issues));
  return result.data;
};
const firstError = (fields: Record<string, unknown>) => {
  const result = parse(fields);
  return result.success ? null : result.error.issues[0]?.message;
};

describe('organizationProfileFieldsSchema', () => {
  it('checks links in browsers without URL.parse (before Chrome 126 and Safari 18)', () => {
    const original = Object.getOwnPropertyDescriptor(URL, 'parse');
    // Removed for this test, as in an older browser.
    Reflect.deleteProperty(URL, 'parse');
    try {
      expect(ok({ websiteUrl: 'https://islandtours.example/' }).websiteUrl).toBe(
        'https://islandtours.example/',
      );
      expect(firstError({ websiteUrl: 'http://islandtours.example/' })).not.toBeNull();
      expect(firstError({ websiteUrl: 'https://user:pass@islandtours.example/' })).not.toBeNull();
    } finally {
      if (original) Object.defineProperty(URL, 'parse', original);
    }
  });

  it('turns missing, empty and blank fields into null', () => {
    expect(ok({})).toEqual(EMPTY_ORGANIZATION_PROFILE);
    expect(ok({ slogan: '', description: '   ', contactPhone: null })).toEqual(
      EMPTY_ORGANIZATION_PROFILE,
    );
  });

  it('keeps and trims what is set; the email is lowercased', () => {
    const data = ok({
      contactPhone: ' +63 917 123 4567 ',
      contactEmail: 'Hello@Island.Example',
      slogan: '  Island hopping since 2010 ',
      description: 'Line one.\nLine two.',
      cancellationPolicy: 'Free cancellation up to 24 hours before.\nNo refund after.',
    });
    expect(data).toMatchObject({
      contactPhone: '+63 917 123 4567',
      contactEmail: 'hello@island.example',
      slogan: 'Island hopping since 2010',
      description: 'Line one.\nLine two.',
    });
  });

  it('keeps one-line fields on one line, and refuses invisible characters in long text', () => {
    expect(firstError({ slogan: 'Hello\nworld' })).not.toBeNull();
    expect(firstError({ address: 'Street\r\nTown' })).not.toBeNull();
    expect(firstError({ description: 'Hi‮there' })).not.toBeNull();
  });

  it('checks phone numbers like guest phones', () => {
    expect(firstError({ contactPhone: '0917 123 4567' })).toBeNull();
    expect(firstError({ whatsappPhone: 'call me' })).toBe('Use digits, spaces, +, ( ) and - only.');
    expect(firstError({ viberPhone: '123' })).toBe('Use 7 to 15 digits.');
  });

  it('enforces the length limits', () => {
    expect(firstError({ slogan: 'x'.repeat(121) })).toBe('Use at most 120 characters.');
    expect(firstError({ description: 'x'.repeat(2001) })).toBe('Use at most 2000 characters.');
  });

  it('accepts links on the expected sites only', () => {
    expect(
      ok({
        facebookUrl: 'https://www.facebook.com/islandtours',
        instagramUrl: 'https://instagram.com/islandtours',
        mapsUrl: 'https://maps.app.goo.gl/abc123',
        websiteUrl: 'https://islandtours.example',
      }).facebookUrl,
    ).toBe('https://www.facebook.com/islandtours');
    expect(firstError({ mapsUrl: 'https://www.google.com/maps/place/El+Nido' })).toBeNull();
    expect(firstError({ mapsUrl: 'https://www.google.com/search?q=x' })).toBe(
      'Use a Google Maps link.',
    );
    expect(firstError({ facebookUrl: 'https://facebook.com.evil.example/x' })).toBe(
      'Use a facebook.com link.',
    );
    expect(firstError({ instagramUrl: 'https://evil.example/instagram.com' })).toBe(
      'Use an instagram.com link.',
    );
  });

  it('refuses links that are not plain https addresses', () => {
    for (const bad of [
      'http://islandtours.example',
      'javascript:alert(1)',
      'data:text/html,x',
      'https://user:pass@islandtours.example',
      'https://islandtours.example/a b',
      'https://islandtours.example/a\tb',
      'https://localhost',
    ]) {
      expect(firstError({ websiteUrl: bad }), bad).not.toBeNull();
    }
  });

  it('stores links in their normal form, so what was checked is what guests get', () => {
    expect(
      ok({
        websiteUrl: 'HTTPS://IslandTours.Example',
        facebookUrl: 'https://faceb%6Fok.com/islandtours',
      }),
    ).toMatchObject({
      websiteUrl: 'https://islandtours.example/',
      facebookUrl: 'https://facebook.com/islandtours',
    });
  });

  it('refuses links that link readers could disagree on (security review)', () => {
    expect(firstError({ facebookUrl: 'https://www.facebook.com\\@evil.example/' })).not.toBeNull();
    expect(firstError({ facebookUrl: 'https:facebook.com/x' })).not.toBeNull();
    expect(firstError({ facebookUrl: 'https:/facebook.com/x' })).not.toBeNull();
    expect(firstError({ facebookUrl: 'https://facebook.com:8443/x' })).not.toBeNull();
    expect(firstError({ mapsUrl: 'https://www.google.com/mapsevil' })).not.toBeNull();
    expect(firstError({ mapsUrl: 'https://www.google.com/maps' })).toBeNull();
  });

  it('refuses Facebook pages that send guests to another site, and dead goo.gl links', () => {
    expect(
      firstError({ facebookUrl: 'https://www.facebook.com/l.php?u=https://evil.example' }),
    ).toBe('Use a facebook.com link.');
    expect(firstError({ facebookUrl: 'https://m.facebook.com/flx/warn/?u=x' })).toBe(
      'Use a facebook.com link.',
    );
    expect(firstError({ mapsUrl: 'https://goo.gl/maps/abc' })).toBe('Use a Google Maps link.');
  });

  it('refuses a website or email address that looks like Kumpas or AGOVA', () => {
    expect(firstError({ websiteUrl: 'https://kumpas-payments.com/deposit' })).not.toBeNull();
    expect(firstError({ websiteUrl: 'https://pay.kumpa5.ph' })).not.toBeNull();
    expect(firstError({ websiteUrl: 'https://agova-payments.com/deposit' })).not.toBeNull();
    expect(firstError({ websiteUrl: 'https://pay.ag0va.ph' })).not.toBeNull();
    expect(firstError({ contactEmail: 'support@kumpas-help.com' })).toBe(
      'Use your own address, not one that looks like Kumpas.',
    );
    expect(firstError({ contactEmail: 'support@agova-help.com' })).toBe(
      'Use your own address, not one that looks like Kumpas.',
    );
    expect(firstError({ contactEmail: 'kumpas.fan@gmail.com' })).toBeNull();
    expect(firstError({ contactEmail: 'agova.fan@gmail.com' })).toBeNull();
    expect(firstError({ websiteUrl: 'https://santiago-vans.ph' })).toBeNull();
  });

  it('accepts a website on a named host only', () => {
    for (const bad of [
      'https://1.1',
      'https://203.0.113.9',
      'https://[::1]',
      'https://localhost.',
      'https://islandtours.example.',
      'https://.',
    ]) {
      expect(firstError({ websiteUrl: bad }), bad).not.toBeNull();
    }
    expect(firstError({ websiteUrl: 'https://xn--bcher-kva.example' })).toBeNull();
    expect(firstError({ websiteUrl: 'https://island-tours.com.ph/about' })).toBeNull();
  });

  it('refuses any invisible formatting character in long text, but keeps emoji joiners', () => {
    for (const hidden of ['\u061C', '\uFEFF', '\u2060', '\u00AD', '\u{E0041}']) {
      expect(firstError({ description: `Hi${hidden}there` }), hidden).not.toBeNull();
    }
    expect(firstError({ description: 'Family trip 👨\u200D👩\u200D👧' })).toBeNull();
  });

  it('refuses fields it does not know', () => {
    expect(parse({ logoUrl: 'https://x.example/logo.png' }).success).toBe(false);
  });
});

describe('updateOrganizationProfileRequestSchema', () => {
  it('needs the business name, on one line', () => {
    expect(updateOrganizationProfileRequestSchema.safeParse({}).success).toBe(false);
    expect(updateOrganizationProfileRequestSchema.safeParse({ name: 'A\nB' }).success).toBe(false);
    expect(
      updateOrganizationProfileRequestSchema.safeParse({ name: ' Island Tours ' }).data,
    ).toEqual({ name: 'Island Tours', ...EMPTY_ORGANIZATION_PROFILE });
  });
});

describe('looksLikeBrand (owner decisions, 2026-12-08 and 2026-12-09)', () => {
  it('catches Kumpas in any disguise', () => {
    for (const name of [
      'Kumpas',
      'KUMPAS Support',
      'Kumpas Security Team',
      'K.U.M.P.A.S',
      'K U M P A S Help',
      'KUM PAS Help',
      'KUMPA5',
      'KUMPA$ Tours',
      'Kúmpás Tours',
      'Ｋｕｍｐａｓ', // full-width letters
      'Ku\u043C\u0440as', // Cyrillic em and er
      'mykumpastours',
      'kurnpas', // "rn" reads as "m"
      'ᴋᴜᴍᴘᴀꜱ',
      'KUMPꙨS', // a character not in the list still reads as Kumpas
    ]) {
      expect(looksLikeBrand(name), name).toBe(true);
    }
  });

  it('leaves ordinary names that share letters with Kumpas alone', () => {
    for (const name of [
      'Campus Tours',
      "Kumpare's Kitchen",
      'Kumpanya Travel',
      'Kumpa Sports',
      'Pasyal Palawan',
      'Dumpas Island Hopping',
    ]) {
      expect(looksLikeBrand(name), name).toBe(false);
    }
  });

  it('still catches AGOVA, the former name, in any disguise', () => {
    for (const name of [
      'AGOVA',
      'AGOVA Support',
      'Agova Security Team',
      'A.G.O.V.A',
      'A G O V A Help',
      'AG0VA',
      '4GOVA',
      'Ágová Tours',
      'Ａｇｏｖａ', // full-width letters
      '\u0430g\u043Eva', // Cyrillic a and o
      'myagovatours',
      'AGO VA Help',
      'AGØVA Support',
      'ᴀɢᴏᴠᴀ',
      'ΛGOVΛ',
      'ɑgova',
      '\u13AA\u13C0\u13EB\u13D9\u13AA', // Cherokee look-alikes
      'AG()VA',
      'AGO\\/A',
      'AGꙨVA', // a character not in the list still reads as AGOVA
    ]) {
      expect(looksLikeBrand(name), name).toBe(true);
    }
  });

  it('leaves ordinary names alone', () => {
    for (const name of [
      'Island Tours',
      'Saga Vacations',
      'Yoga Vacation El Nido',
      'Agos Tours',
      'Santiago Van Rentals',
      'Bago Valley Resort',
      'Lago Vacations',
      'Santiago Valdez Tours',
      'Iago Vargas Travel',
      'Tour 4 Go Van',
      'Отель Палаван', // another script, nothing like AGOVA
    ]) {
      expect(looksLikeBrand(name), name).toBe(false);
    }
  });
});

describe('the settings form', () => {
  it('starts from the saved settings, empty for what is not set', () => {
    const values = profileToFormValues('Island Tours', {
      ...EMPTY_ORGANIZATION_PROFILE,
      slogan: 'Since 2010',
    });
    expect(values).toMatchObject({ name: 'Island Tours', slogan: 'Since 2010', address: '' });
    expect(organizationProfileFormSchema.parse(values)).toEqual({
      name: 'Island Tours',
      ...EMPTY_ORGANIZATION_PROFILE,
      slogan: 'Since 2010',
    });
  });
});
