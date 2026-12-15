import { describe, expect, it } from 'vitest';
import { contactHref, REQUEST_ACCESS_SUBJECT, websiteRequestHref } from '../src/lib/contact';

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

describe('websiteRequestHref', () => {
  const ID = '019a0000-0000-7000-8000-000000000001';
  const parts = (href: string) => {
    const url = new URL(href);
    return {
      to: url.pathname,
      subject: url.searchParams.get('subject'),
      body: url.searchParams.get('body'),
    };
  };

  it('names the business and its id in the subject and the body', () => {
    const href = websiteRequestHref('team@example.com', { id: ID, name: 'Island Tours' });
    expect(href).not.toBeNull();
    expect(parts(href!)).toEqual({
      to: 'team@example.com',
      subject: `Website plan request: Island Tours (${ID})`,
      body: `Please move Island Tours to the Website plan.\r\n\r\nBusiness ID: ${ID}\r\n`,
    });
  });

  it('keeps characters that mean something in a link inside the subject', () => {
    const href = websiteRequestHref('team@example.com', { id: ID, name: 'Sun & Sea? #1 =ok' })!;
    expect(href).not.toMatch(/[&?]body=.*[&?]subject=/);
    expect(parts(href).subject).toBe(`Website plan request: Sun & Sea? #1 =ok (${ID})`);
    expect(href.split('&')).toHaveLength(2);
  });

  it('puts the name on one line and keeps it short', () => {
    const href = websiteRequestHref('team@example.com', {
      id: ID,
      name: `Line one\r\nBcc: x@example.com\u202e${'a'.repeat(200)}`,
    })!;
    const { subject } = parts(href);
    expect(subject).not.toMatch(/[\r\n\u202e]/);
    expect(subject).toContain('Line one Bcc: x@example.com');
    const name = subject!.slice('Website plan request: '.length, -` (${ID})`.length);
    expect(Array.from(name)).toHaveLength(80);
  });

  it('is null without an address', () => {
    expect(websiteRequestHref(undefined, { id: ID, name: 'Island Tours' })).toBeNull();
    expect(websiteRequestHref('', { id: ID, name: 'Island Tours' })).toBeNull();
  });
});
