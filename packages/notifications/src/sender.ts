import { singleLine } from './text';

/** The longest sender name used; a longer business name is cut. */
export const SENDER_NAME_MAX_LENGTH = 64;

/** Characters that show as blank space yet are letters, so singleLine keeps them. */
const BLANK_FILLERS = /[\u115F\u1160\u3164\uFFA0\u2800\u180E]/g;

/** The address in a configured sender such as `Kumpas <no-reply@mail.example.com>`. */
function senderAddress(from: string): string {
  return /<([^<>\s]+)>\s*$/.exec(from)?.[1] ?? from.trim();
}

/**
 * The configured sender with another name shown, such as a business's name on its guests' emails.
 * The address stays the configured one: only that domain is verified to send. The name is put on
 * one line and loses the characters that could end a quoted name or start another address, so it
 * can never change where the email comes from (security review, 2026-12-13).
 */
export function senderWithName(from: string, name: string | undefined): string {
  if (name === undefined) return from;
  // Also no "@": a name like "security@bank.example" would show as an address (security review,
  // 2026-12-13). Blank fillers that show nothing go too.
  const flat = singleLine(name.replace(/["\\<>@]/g, ' ').replace(BLANK_FILLERS, ' '));
  // Cut by whole characters, never through an emoji's two halves.
  const clean = Array.from(flat).slice(0, SENDER_NAME_MAX_LENGTH).join('').trim();
  return clean === '' ? from : `"${clean}" <${senderAddress(from)}>`;
}

/**
 * A Reply-To address, only when it looks like one plain address: nothing that could add another
 * address or a header. Otherwise none, and replies go nowhere rather than somewhere unexpected.
 */
export function safeReplyTo(address: string | undefined): string | undefined {
  if (address === undefined) return undefined;
  const value = address.trim();
  return value.length <= 254 &&
    /^[^\s@<>",;:\\()[\]\p{Cc}]+@[^\s@<>",;:\\()[\]\p{Cc}]+\.[^\s@<>",;:\\()[\]\p{Cc}]+$/u.test(
      value,
    )
    ? value
    : undefined;
}
