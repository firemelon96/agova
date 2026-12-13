import { describe, expect, it } from 'vitest';
import { SENDER_NAME_MAX_LENGTH, safeReplyTo, senderWithName } from '../src/index';

const FROM = 'Kumpas <no-reply@mail.example.test>';

describe('senderWithName', () => {
  it('shows the given name with the configured address', () => {
    expect(senderWithName(FROM, 'Island Tours')).toBe(
      '"Island Tours" <no-reply@mail.example.test>',
    );
  });

  it('keeps the configured sender without a name, or when nothing of it is left', () => {
    expect(senderWithName(FROM, undefined)).toBe(FROM);
    expect(senderWithName(FROM, ' "<>\n ')).toBe(FROM);
  });

  it('works with a bare configured address', () => {
    expect(senderWithName('no-reply@mail.example.test', 'Tours')).toBe(
      '"Tours" <no-reply@mail.example.test>',
    );
  });

  it('cannot end the quoted name, add an address or a header', () => {
    const sent = senderWithName(FROM, 'Evil" <attacker@x.test>\r\nBcc: v@x.test\\');
    expect(sent.endsWith('<no-reply@mail.example.test>')).toBe(true);
    expect(sent.match(/</g)).toHaveLength(1);
    expect(sent.match(/"/g)).toHaveLength(2);
    expect(sent).not.toMatch(/[\r\n\\]/);
  });

  it('never shows a name that looks like an address', () => {
    expect(senderWithName(FROM, 'security@bank.example')).toBe(
      '"security bank.example" <no-reply@mail.example.test>',
    );
  });

  it('drops blank fillers and cuts by whole characters', () => {
    expect(senderWithName(FROM, '\u3164Tours\u115F')).toBe('"Tours" <no-reply@mail.example.test>');
    const sent = senderWithName(FROM, '🌴'.repeat(100));
    expect(sent).toBe(`"${'🌴'.repeat(SENDER_NAME_MAX_LENGTH)}" <no-reply@mail.example.test>`);
  });

  it('cuts a long name', () => {
    const sent = senderWithName(FROM, 'A'.repeat(200));
    expect(sent).toBe(`"${'A'.repeat(SENDER_NAME_MAX_LENGTH)}" <no-reply@mail.example.test>`);
  });
});

describe('safeReplyTo', () => {
  it('keeps one plain address', () => {
    expect(safeReplyTo(' hello@islandtours.ph ')).toBe('hello@islandtours.ph');
  });

  it('drops anything that could add an address or a header', () => {
    for (const bad of [
      'a@b.test, c@d.test',
      'a@b.test\r\nBcc: c@d.test',
      'Name <a@b.test>',
      'a@b',
      'not an address',
      '',
    ]) {
      expect(safeReplyTo(bad)).toBeUndefined();
    }
    expect(safeReplyTo(undefined)).toBeUndefined();
  });
});
