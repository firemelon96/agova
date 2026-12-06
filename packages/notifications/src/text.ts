// Control characters (including CR/LF and tabs), format characters such as bidi overrides, and
// the Unicode line and paragraph separators.
const UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029]+/gu;

/**
 * Makes user-supplied text, such as a person's or an organization's name, safe to put in an email
 * subject or on one line of a body: no line breaks, no invisible control or direction characters.
 * Runs of them become one space.
 */
export function singleLine(value: string): string {
  return value.replace(UNSAFE, ' ').replace(/ {2,}/g, ' ').trim();
}

/** True if the text has characters that singleLine would remove. */
export function hasUnsafeCharacters(value: string): boolean {
  return new RegExp(UNSAFE.source, 'u').test(value);
}
