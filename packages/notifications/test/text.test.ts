import { describe, expect, it } from 'vitest';
import { hasUnsafeCharacters, singleLine } from '../src/text';

describe('singleLine', () => {
  it.each([
    ['Ana\r\nhttps://evil.example', 'Ana https://evil.example'],
    ['Ana\nBcc: x@example.test', 'Ana Bcc: x@example.test'],
    ['Island\u2028Tours', 'Island Tours'],
    ['Tab\there', 'Tab here'],
    ['Right\u202Eto-left', 'Right to-left'],
    ['  Plain Name  ', 'Plain Name'],
  ])('flattens %j', (input, expected) => {
    expect(singleLine(input)).toBe(expected);
  });

  it('keeps accented and non-Latin names', () => {
    expect(singleLine('José Ñiño 李')).toBe('José Ñiño 李');
  });
});

describe('hasUnsafeCharacters', () => {
  it('detects line breaks and invisible characters, every time', () => {
    expect(hasUnsafeCharacters('a\nb')).toBe(true);
    expect(hasUnsafeCharacters('a\nb')).toBe(true);
    expect(hasUnsafeCharacters('a\u200Bb')).toBe(true);
    expect(hasUnsafeCharacters('José')).toBe(false);
  });
});
