import { createElement as h, type CSSProperties, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Body, Button, Container, Head, Hr, Html, Preview, Section, Text } from 'react-email';
import type { EmailMessage } from './types';

// One shared layout for AGOVA's emails (React Email). An email is written once, as blocks; its
// plain-text part and its HTML part are both built from them, so the two always say the same
// thing, and every email still reads correctly without HTML (ADR-0010). Written with
// createElement rather than JSX, so no app or tool needs JSX settings to build it.
//
// Text in blocks is plain text, escaped by React in the HTML part. Callers still put user-supplied
// names through singleLine(), as before, for the text part and subject.

export type EmailBlock =
  /** A paragraph. */
  | { kind: 'paragraph'; text: string }
  /**
   * A link with its introduction. Text: the introduction, then the address on its own line.
   * HTML: the introduction, a button with the label, and the address for clients without buttons.
   */
  | { kind: 'link'; intro: string; url: string; label: string }
  /** Label and value rows, such as "Reference: ABCD2345". */
  | { kind: 'details'; rows: readonly (readonly [label: string, value: string])[] };

/**
 * A business's look, for the emails it sends its guests (owner decision, 2026-12-13): its name
 * heads the email in place of Kumpas's, in its brand colour and heading font, and Kumpas's footer
 * goes. Text only, no logo: emails load nothing remote (owner decision, 2026-12-08, kept).
 */
export interface EmailBrand {
  name: string;
  /** A colour from the website palette (`#rrggbb`), which white text reads on. */
  colour: string;
  /** Serif headings, as the website's "Classic" font pairing. */
  serif: boolean;
}

export interface EmailContent {
  to: string;
  subject: string;
  blocks: readonly EmailBlock[];
  /** Without it, Kumpas's own look: for emails to the business's members and to users. */
  brand?: EmailBrand;
}

/** Brand colours (docs/design-system.md). */
const PRIMARY = '#2563EB';
const TEXT = '#0F172A';
const MUTED = '#475569';
const BACKGROUND = '#F8FAFC';
const BORDER = '#E2E8F0';
const FONT = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";
const HEX = /^#[0-9a-fA-F]{6}$/;

/** The longest preview text mail apps show next to the subject. */
const PREVIEW_MAX_LENGTH = 140;

/**
 * Only web addresses become links; anything else is a bug in the caller. Whitespace and control
 * characters are refused outright: URL parsing would quietly drop them, so the address checked
 * would not be the one sent (security review, 2026-12-08).
 */
function checkedUrl(url: string): string {
  const parsed = /[\s\p{Cc}]/u.test(url) ? null : URL.parse(url);
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    throw new Error('Email links must be http or https addresses');
  }
  return url;
}

function blockText(block: EmailBlock): string {
  switch (block.kind) {
    case 'paragraph':
      return block.text;
    case 'link':
      return `${block.intro}\n${block.url}`;
    case 'details':
      return block.rows.map(([label, value]) => `${label}: ${value}`).join('\n');
  }
}

const paragraph: CSSProperties = { margin: '0 0 16px', fontSize: '15px', lineHeight: '24px' };
const small: CSSProperties = { margin: '0 0 16px', fontSize: '13px', lineHeight: '20px' };

function blockHtml(block: EmailBlock, key: number, accent: string): ReactNode {
  switch (block.kind) {
    case 'paragraph':
      return h(Text, { key, style: { ...paragraph, color: TEXT } }, block.text);
    case 'link':
      return h(
        Section,
        { key, style: { margin: '0 0 16px' } },
        h(Text, { style: { ...paragraph, color: TEXT } }, block.intro),
        h(
          Button,
          {
            href: block.url,
            style: {
              backgroundColor: accent,
              color: '#FFFFFF',
              borderRadius: '8px',
              padding: '12px 20px',
              fontSize: '15px',
              fontWeight: 600,
              textDecoration: 'none',
            },
          },
          block.label,
        ),
        h(
          Text,
          { style: { ...small, color: MUTED, margin: '12px 0 0', wordBreak: 'break-all' } },
          'Or open this address: ',
          h('a', { href: block.url, style: { color: accent } }, block.url),
        ),
      );
    case 'details':
      return h(
        'table',
        {
          key,
          role: 'presentation',
          cellPadding: 0,
          cellSpacing: 0,
          style: { margin: '0 0 16px', fontSize: '15px', lineHeight: '24px', color: TEXT },
        },
        h(
          'tbody',
          null,
          block.rows.map(([label, value], row) =>
            h(
              'tr',
              { key: row },
              h(
                'td',
                { style: { color: MUTED, padding: '0 16px 4px 0', verticalAlign: 'top' } },
                label,
              ),
              h('td', { style: { padding: '0 0 4px', verticalAlign: 'top' } }, value),
            ),
          ),
        ),
      );
  }
}

/** The email's heading: the business's name in its colour and font, or Kumpas. */
function heading(brand: EmailBrand | undefined, accent: string): ReactNode {
  const style: CSSProperties = {
    margin: 0,
    fontFamily: brand?.serif ? SERIF : `'Space Grotesk', ${FONT}`,
    fontSize: '22px',
    lineHeight: '28px',
    fontWeight: 700,
    letterSpacing: brand ? '-0.01em' : '0.04em',
    color: accent,
  };
  return h(Text, { style: { ...style, margin: '0 0 24px' } }, brand ? brand.name : 'Kumpas');
}

function layout(content: EmailContent): ReactNode {
  const { brand } = content;
  const accent = brand && HEX.test(brand.colour) ? brand.colour : PRIMARY;
  const first = content.blocks.find((b) => b.kind === 'paragraph')?.text ?? content.subject;
  return h(
    Html,
    { lang: 'en' },
    // Without it, phones lay the email out at desktop width and zoom out.
    h(
      Head,
      null,
      h('title', null, content.subject),
      h('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
    ),
    // The title is the subject, set above, not the preview text.
    h(Preview, { useTitleTag: false, children: first.slice(0, PREVIEW_MAX_LENGTH) }),
    h(
      Body,
      { style: { backgroundColor: BACKGROUND, fontFamily: FONT, margin: 0, padding: '24px 12px' } },
      h(
        Container,
        {
          style: {
            maxWidth: '560px',
            backgroundColor: '#FFFFFF',
            border: `1px solid ${BORDER}`,
            borderRadius: '12px',
          },
        },
        // Padding on an inner section: on the full-width table it would overflow narrow screens.
        h(
          Section,
          { style: { padding: '28px 24px' } },
          heading(brand, accent),
          content.blocks.map((block, key) => blockHtml(block, key, accent)),
          // A business's email ends with its own words: no Kumpas footer (owner decision).
          brand
            ? null
            : [
                h(Hr, {
                  key: 'rule',
                  style: { borderTop: `1px solid ${BORDER}`, margin: '24px 0 16px' },
                }),
                h(
                  Text,
                  { key: 'footer', style: { ...small, color: MUTED, margin: 0 } },
                  'Kumpas · Business in Motion',
                ),
              ],
        ),
      ),
    ),
  );
}

/** Builds the email's plain-text part and its HTML part from the same blocks. */
export function composeEmail(content: EmailContent): EmailMessage {
  for (const block of content.blocks) if (block.kind === 'link') checkedUrl(block.url);
  return {
    to: content.to,
    subject: content.subject,
    text: content.blocks.map(blockText).join('\n\n'),
    html: `<!DOCTYPE html>${renderToStaticMarkup(layout(content))}`,
  };
}
