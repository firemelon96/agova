import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Checks the colour pairs the design system relies on against WCAG 2.2 contrast minimums
// (docs/design-system.md), reading the OKLCH values straight from globals.css.
const css = readFileSync(resolve(import.meta.dirname, '../src/app/globals.css'), 'utf8');

function tokens(selector: string): Map<string, [number, number, number]> {
  const block = new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}[^{]*\\{([^}]*)\\}`).exec(css);
  if (!block?.[1]) throw new Error(`No ${selector} block in globals.css`);
  const map = new Map<string, [number, number, number]>();
  for (const m of block[1].matchAll(/--([a-z-]+):\s*oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/g)) {
    map.set(m[1] ?? '', [Number(m[2]), Number(m[3]), Number(m[4])]);
  }
  return map;
}

/** OKLCH to relative luminance (via linear sRGB, clamped to the sRGB gamut). */
function luminance([l, c, h]: [number, number, number]): number {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const r = clamp(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_);
  const g = clamp(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_);
  const bl = clamp(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

function contrast(x: [number, number, number], y: [number, number, number]): number {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = 4.5; // normal-size text
const NON_TEXT = 3; // focus rings and input borders (WCAG 1.4.11)

const pairs: [fg: string, bg: string, min: number][] = [
  ['foreground', 'background', TEXT],
  ['card-foreground', 'card', TEXT],
  ['popover-foreground', 'popover', TEXT],
  ['primary-foreground', 'primary', TEXT],
  ['secondary-foreground', 'secondary', TEXT],
  ['muted-foreground', 'background', TEXT],
  ['muted-foreground', 'card', TEXT],
  ['muted-foreground', 'muted', TEXT],
  ['accent-foreground', 'accent', TEXT],
  ['destructive-foreground', 'destructive', TEXT],
  ['brand-foreground', 'brand', TEXT],
  ['highlight-foreground', 'highlight', TEXT],
  ['success-text', 'success-subtle', TEXT],
  ['warning-text', 'warning-subtle', TEXT],
  ['info-text', 'info-subtle', TEXT],
  ['destructive-text', 'destructive-subtle', TEXT],
  ['ring', 'background', NON_TEXT],
  ['ring', 'card', NON_TEXT],
  ['input', 'card', NON_TEXT],
  ['input', 'background', NON_TEXT],
];

describe.each([':root', '.dark'])('%s colour tokens', (selector) => {
  const theme = tokens(selector);

  it.each(pairs)('%s on %s meets %d:1', (fg, bg, min) => {
    const a = theme.get(fg);
    const b = theme.get(bg);
    expect(a, `--${fg}`).toBeDefined();
    expect(b, `--${bg}`).toBeDefined();
    expect(contrast(a!, b!)).toBeGreaterThanOrEqual(min);
  });

  it('defines every token the light theme defines', () => {
    expect([...theme.keys()].sort()).toEqual([...tokens(':root').keys()].sort());
  });
});
