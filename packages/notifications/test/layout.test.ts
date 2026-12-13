import { describe, expect, it } from 'vitest';
import { composeEmail, type EmailBlock } from '../src/index';

const url = 'https://app.example.test/o/1/bookings/2?a=1&b=2';

const blocks: EmailBlock[] = [
  { kind: 'paragraph', text: 'Hello Ana,' },
  {
    kind: 'details',
    rows: [
      ['Reference', 'ABCD2345'],
      ['Trip', 'Island Tour'],
    ],
  },
  { kind: 'link', intro: 'Open the booking:', url, label: 'Open the booking' },
];

describe('composeEmail', () => {
  it('builds the text part from the blocks: blank lines between, the address on its own line', () => {
    const email = composeEmail({ to: 'p@example.test', subject: 'Subject', blocks });
    expect(email.to).toBe('p@example.test');
    expect(email.subject).toBe('Subject');
    expect(email.text).toBe(
      [
        'Hello Ana,',
        '',
        'Reference: ABCD2345',
        'Trip: Island Tour',
        '',
        'Open the booking:',
        url,
      ].join('\n'),
    );
  });

  it('builds an HTML part with the wordmark, a button and the address for clients without buttons', () => {
    const { html } = composeEmail({ to: 'p@example.test', subject: 'Subject', blocks });
    expect(html).toMatch(/^<!DOCTYPE html><html[^>]* lang="en"/);
    expect(html).toContain('>Kumpas<');
    expect(html).toContain('<title>Subject</title>');
    expect(html).toContain('name="viewport"');
    // The button and the plain link, both to the same escaped address.
    const href = 'href="https://app.example.test/o/1/bookings/2?a=1&amp;b=2"';
    expect(html?.split(href)).toHaveLength(3);
    expect(html).toContain('Open the booking</');
    expect(html).toContain('>Reference<');
    expect(html).toContain('>ABCD2345<');
  });

  it('has exactly one title, the subject (the preview text is not a title)', () => {
    const { html } = composeEmail({ to: 'p@example.test', subject: 'Subject', blocks });
    expect(html?.match(/<title>/g)).toHaveLength(1);
  });

  it('escapes text in the HTML part, so names cannot add markup or links', () => {
    const hostile = '<script>alert(1)</script><a href="https://evil.example">x</a>';
    const { html, text } = composeEmail({
      to: 'p@example.test',
      subject: hostile,
      blocks: [
        { kind: 'paragraph', text: hostile },
        { kind: 'details', rows: [[hostile, hostile]] },
        { kind: 'link', intro: hostile, url, label: hostile },
      ],
    });
    expect(html).not.toContain('<script');
    expect(html).not.toContain('evil.example">');
    expect(html).toContain('&lt;script&gt;');
    // The text part is plain text, unchanged.
    expect(text).toContain(hostile);
  });

  it('refuses links that are not web addresses', () => {
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,x',
      'not a url',
      'mailto:a@b.test',
      '\nhttps://app.example.test/x',
      'https://app.example.test/x\t',
      'https://app.example.test/a b',
    ]) {
      expect(() =>
        composeEmail({
          to: 'p@example.test',
          subject: 's',
          blocks: [{ kind: 'link', intro: 'i', url: bad, label: 'l' }],
        }),
      ).toThrow('Email links must be http or https addresses');
    }
  });

  it('loads nothing remote: no images, stylesheets, scripts or fonts (no tracking from the layout)', () => {
    const { html } = composeEmail({ to: 'p@example.test', subject: 'Subject', blocks });
    expect(html).not.toMatch(/<img|<link|<script|<iframe|@import|url\(/i);
    expect(html).not.toMatch(/\ssrc=/i);
  });
});

describe('composeEmail with a business brand', () => {
  const brand = { name: 'Island Tours', colour: '#c2410c', serif: true };

  it('heads the email with the business name in its colour and serif font, without Kumpas', () => {
    const { html, text } = composeEmail({
      to: 'p@example.test',
      subject: 'Subject',
      blocks,
      brand,
    });
    expect(html).toContain('Island Tours');
    expect(html).not.toContain('Kumpas');
    expect(html).toContain('Georgia');
    // The button and the address link wear the brand colour.
    expect(html).toContain('background-color:#c2410c');
    expect(html).not.toMatch(/#2563EB/i);
    // The text part is the blocks alone, the same as before.
    expect(text).toBe(composeEmail({ to: 'p@example.test', subject: 'Subject', blocks }).text);
  });

  it('keeps Kumpas blue for a colour that is not #rrggbb', () => {
    const { html } = composeEmail({
      to: 'p@example.test',
      subject: 'Subject',
      blocks,
      brand: { ...brand, colour: 'red;background:url(https://x.test/a)' },
    });
    expect(html).toMatch(/#2563EB/i);
    expect(html).not.toContain('x.test');
  });

  it('escapes the business name and still loads nothing remote', () => {
    const { html } = composeEmail({
      to: 'p@example.test',
      subject: 'Subject',
      blocks,
      brand: { ...brand, name: '<img src="https://x.test/t.png">Tours' },
    });
    // The name shows as text: escaped, never an element.
    expect(html).toContain('&lt;img');
    expect(html).not.toMatch(/<img|<link|<script|<iframe|@import|url\(/i);
  });

  it('uses the sans heading for the modern pairing', () => {
    const { html } = composeEmail({
      to: 'p@example.test',
      subject: 'Subject',
      blocks,
      brand: { ...brand, serif: false },
    });
    expect(html).not.toContain('Georgia');
  });
});
