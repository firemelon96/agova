import { describe, expect, it } from 'vitest';
import {
  defaultWebsiteContent,
  WEBSITE_HEADLINE_MAX_LENGTH,
  websiteContentSchema,
  websiteImageSlotSchema,
  type WebsiteContent,
} from '../src';

const base: WebsiteContent = defaultWebsiteContent('Island Tours', 'Small groups.');

const issue = (value: unknown) => websiteContentSchema.safeParse(value).error?.issues[0]?.message;

describe('websiteContentSchema (ADR-0017)', () => {
  it('accepts the first draft for any business', () => {
    expect(websiteContentSchema.parse(base)).toEqual(base);
    const long = defaultWebsiteContent(`  ${'N'.repeat(120)}  `, 'x'.repeat(5000));
    expect(long.cover.headline).toHaveLength(WEBSITE_HEADLINE_MAX_LENGTH);
    expect(websiteContentSchema.safeParse(long).success).toBe(true);
    expect(defaultWebsiteContent('A', null).about.body).toBe('');
  });

  it('trims text', () => {
    const parsed = websiteContentSchema.parse({
      ...base,
      cover: { headline: '  Hello  ', tagline: ' Hi ' },
    });
    expect(parsed.cover).toEqual({ headline: 'Hello', tagline: 'Hi' });
  });

  it('refuses unknown keys, presets, colours and fonts', () => {
    expect(websiteContentSchema.safeParse({ ...base, css: 'body{}' }).success).toBe(false);
    expect(websiteContentSchema.safeParse({ ...base, preset: 'x' }).success).toBe(false);
    expect(websiteContentSchema.safeParse({ ...base, brandColour: '#000' }).success).toBe(false);
    expect(websiteContentSchema.safeParse({ ...base, fontPairing: 'comic' }).success).toBe(false);
    expect(
      websiteContentSchema.safeParse({ ...base, trips: { enabled: true, heading: 'x' } }).success,
    ).toBe(false);
  });

  it('needs a headline, and a filled quote and question', () => {
    expect(issue({ ...base, cover: { headline: ' ', tagline: '' } })).toBe('Enter a headline.');
    expect(
      issue({ ...base, quotes: { enabled: true, items: [{ quote: 'x', name: '', detail: '' }] } }),
    ).toBe('Enter who said it.');
    expect(
      issue({ ...base, faq: { enabled: false, items: [{ question: 'Q?', answer: ' ' }] } }),
    ).toBe('Enter the answer.');
  });

  it('limits how many quotes and questions there are', () => {
    const quote = { quote: 'Great', name: 'Ana', detail: '' };
    expect(issue({ ...base, quotes: { enabled: true, items: Array(7).fill(quote) } })).toBe(
      'Add at most 6 quotes.',
    );
    const question = { question: 'Q?', answer: 'A.' };
    expect(issue({ ...base, faq: { enabled: true, items: Array(13).fill(question) } })).toBe(
      'Add at most 12 questions.',
    );
  });

  it('refuses line breaks in one-line text and invisible characters anywhere', () => {
    expect(
      websiteContentSchema.safeParse({ ...base, cover: { headline: 'a\nb', tagline: '' } }).success,
    ).toBe(false);
    expect(
      websiteContentSchema.safeParse({ ...base, about: { enabled: true, body: 'a​b' } }).success,
    ).toBe(false);
    expect(
      websiteContentSchema.safeParse({ ...base, about: { enabled: true, body: 'a\nb' } }).success,
    ).toBe(true);
  });

  it('reads content saved before the about photo had a description', () => {
    const parsed = websiteContentSchema.parse({ ...base, about: { enabled: true, body: 'Hi' } });
    expect(parsed.about.photoAlt).toBe('');
  });

  it('keeps the about photo description to one short line', () => {
    const about = (photoAlt: string) => ({ ...base, about: { enabled: true, body: '', photoAlt } });
    expect(websiteContentSchema.parse(about('  Our boat  ')).about.photoAlt).toBe('Our boat');
    expect(websiteContentSchema.safeParse(about('a\nb')).success).toBe(false);
    expect(issue(about('x'.repeat(151)))).toBe('Use at most 150 characters.');
  });
});

describe('websiteImageSlotSchema', () => {
  it('names the three pictures only', () => {
    expect(websiteImageSlotSchema.options).toEqual(['logo', 'cover', 'about']);
    expect(websiteImageSlotSchema.safeParse('gallery').success).toBe(false);
  });
});
