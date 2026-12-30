import { z } from 'zod';
import { isOneLine, NO_LINE_BREAKS } from './organizations';

// Text people type, checked the same way everywhere it is accepted.

// Control characters other than line breaks and tabs, line and paragraph separators, and every
// invisible formatting character (direction marks and overrides, zero-width spaces, the tag
// characters that can hide text): they make text read differently from how it is stored.
// Zero-width joiners stay allowed: emoji and some scripts need them (security review, 2026-12-08).
const UNSAFE_TEXT = /(?![\n\r\t\u200C\u200D])[\p{Cc}\p{Cf}\u2028\u2029]/u;

/** Whether multi-line text is free of control and invisible formatting characters. */
export function isSafeText(value: string): boolean {
  return !UNSAFE_TEXT.test(value);
}
export const UNSAFE_TEXT_MESSAGE = 'Remove control and invisible formatting characters.';

/** Trimmed text on one line, at most `max` characters. */
export function oneLineText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .refine(isOneLine, NO_LINE_BREAKS);
}

/** Trimmed text, line breaks allowed, at most `max` characters. */
export function multiLineText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .refine((value) => isSafeText(value), UNSAFE_TEXT_MESSAGE);
}
