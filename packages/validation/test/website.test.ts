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

  it('reads content saved before the new home page, and keeps its text', () => {
    const { facts: _facts, compare: _compare, ...rest } = base;
    const old = {
      ...rest,
      cover: { headline: 'Hello', tagline: 'Small boats.' },
      contact: { enabled: false },
    };
    const parsed = websiteContentSchema.parse(old);
    expect(parsed.cover.tagline).toBe('Small boats.');
    expect(parsed.facts).toEqual({ enabled: true, since: '', groupSize: '' });
    expect(parsed.compare).toEqual({ enabled: true, advice: '', tripIds: [] });
    expect(parsed.contact).toEqual({ enabled: false, directions: '' });
  });

  it('compares at most five trips, each once', () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const compare = (tripIds: string[]) => ({
      ...base,
      compare: { enabled: true, advice: '', tripIds },
    });
    const five = [1, 2, 3, 4, 5].map(id);
    expect(websiteContentSchema.parse(compare(five)).compare.tripIds).toEqual(five);
    expect(issue(compare([...five, id(6)]))).toBe('Pick at most 5 trips to compare.');
    expect(issue(compare([id(1), id(1)]))).toBe('Pick each trip once.');
    expect(websiteContentSchema.safeParse(compare(['tour-a'])).success).toBe(false);
  });

  it('keeps the new texts short, and only directions may have line breaks', () => {
    const facts = (since: string) => ({ ...base, facts: { enabled: true, since, groupSize: '' } });
    expect(websiteContentSchema.parse(facts(' 2012 ')).facts.since).toBe('2012');
    expect(issue(facts('x'.repeat(61)))).toBe('Use at most 60 characters.');
    expect(websiteContentSchema.safeParse(facts('a\nb')).success).toBe(false);
    const directions = (text: string) => ({
      ...base,
      contact: { enabled: true, directions: text },
    });
    expect(websiteContentSchema.safeParse(directions('By tricycle.\nAsk for us.')).success).toBe(
      true,
    );
    expect(issue(directions('x'.repeat(501)))).toBe('Use at most 500 characters.');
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
