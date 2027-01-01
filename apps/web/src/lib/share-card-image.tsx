import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { titleFit, TITLE_LINE_HEIGHT, type ShareCard } from './share-card';

// Draws the share card (share-card.ts), after the board "Share card".

const SIZE = { width: 1200, height: 630 };
const BLUE = '#2563eb';
const INK = '#0f172a';
const MUTED = '#475569';

const font = (file: string) => readFile(join(process.cwd(), 'src/assets/share-card', file));
let fonts: Promise<[Buffer, Buffer, Buffer]> | undefined;
/** Read once. Given to the drawing, so it never asks Google for a font. */
function loadFonts() {
  fonts ??= Promise.all([
    font('Inter-Regular.ttf'),
    font('Inter-SemiBold.ttf'),
    font('SpaceGrotesk-Bold.ttf'),
  ]).catch((err: unknown) => {
    fonts = undefined;
    throw err;
  });
  return fonts;
}

async function draw(card: ShareCard): Promise<ArrayBuffer> {
  const [regular, semibold, grotesk] = await loadFonts();
  const { size, lines } = titleFit(card.title);
  const notch = {
    position: 'absolute',
    left: 692,
    width: 56,
    height: 56,
    borderRadius: 28,
  } as const;
  const image = new ImageResponse(
    <div
      style={{
        display: 'flex',
        width: '100%',
        height: '100%',
        padding: 56,
        background: BLUE,
        color: INK,
        fontFamily: 'Inter',
      }}
    >
      <div
        style={{
          position: 'relative',
          display: 'flex',
          width: 1088,
          height: 518,
          background: '#ffffff',
          borderRadius: 32,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            width: 720,
            padding: '52px 56px',
          }}
        >
          {card.business && (
            <div
              style={{
                display: 'block',
                lineClamp: 2,
                fontSize: 36,
                lineHeight: '44px',
                fontWeight: 600,
                color: MUTED,
              }}
            >
              {card.business}
            </div>
          )}
          <div
            style={{
              display: 'block',
              lineClamp: lines,
              wordBreak: 'break-word',
              fontFamily: 'Space Grotesk',
              fontSize: size,
              lineHeight: TITLE_LINE_HEIGHT,
              fontWeight: 700,
              letterSpacing: '-0.03em',
            }}
          >
            {card.title}
          </div>
          <div
            style={{
              display: 'block',
              lineClamp: 2,
              fontSize: 36,
              lineHeight: '44px',
              color: MUTED,
            }}
          >
            {card.detail}
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            width: 368,
            padding: '52px 40px',
            borderLeft: '4px dashed #cbd5e1',
          }}
        >
          <div style={{ fontSize: 44, lineHeight: '54px', fontWeight: 600 }}>Pick your date</div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: 88,
              borderRadius: 16,
              background: INK,
              color: '#ffffff',
              fontSize: 38,
              fontWeight: 600,
            }}
          >
            Book online
          </div>
        </div>
        <div style={{ ...notch, top: -28, background: BLUE }} />
        <div style={{ ...notch, bottom: -28, background: BLUE }} />
      </div>
    </div>,
    {
      ...SIZE,
      fonts: [
        { name: 'Inter', data: regular, weight: 400 },
        { name: 'Inter', data: semibold, weight: 600 },
        { name: 'Space Grotesk', data: grotesk, weight: 700 },
      ],
    },
  );
  return image.arrayBuffer();
}

/**
 * Cards drawn, or being drawn, in this process, by the words on them. Crawlers that arrive
 * together for a newly shared link wait for one drawing.
 */
const DRAWN_MAX = 32;
const drawn = new Map<string, Promise<ArrayBuffer>>();

/** The card as a 1200 × 630 PNG. */
export function shareCardPng(card: ShareCard): Promise<ArrayBuffer> {
  const key = JSON.stringify(card);
  const kept = drawn.get(key);
  if (kept) return kept;
  const drawing = draw(card);
  const oldest = drawn.keys().next();
  if (drawn.size >= DRAWN_MAX && !oldest.done) drawn.delete(oldest.value);
  drawn.set(key, drawing);
  // A failure is not kept: the next request tries again.
  drawing.catch(() => drawn.delete(key));
  return drawing;
}
