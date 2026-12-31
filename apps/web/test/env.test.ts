import { describe, expect, it } from 'vitest';
import { EnvError, parseServerEnv } from '../src/env';

describe('parseServerEnv', () => {
  it('accepts an http(s) base URL', () => {
    expect(parseServerEnv({ API_INTERNAL_URL: 'http://127.0.0.1:4000' })).toEqual({
      API_INTERNAL_URL: 'http://127.0.0.1:4000',
    });
  });

  it('names a missing variable', () => {
    expect(() => parseServerEnv({})).toThrow(EnvError);
    expect(() => parseServerEnv({})).toThrow('API_INTERNAL_URL: is required');
  });

  it.each(['127.0.0.1:4000', 'http://127.0.0.1:4000/', 'http://api/v1', 'ftp://api'])(
    'rejects %j without echoing it',
    (value) => {
      try {
        parseServerEnv({ API_INTERNAL_URL: value });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(EnvError);
        expect((err as EnvError).problems).toEqual([
          'API_INTERNAL_URL: Must be an http(s) base URL with no path',
        ]);
        expect((err as Error).message).not.toContain(value);
      }
    },
  );

  it('reads an optional contact address; empty means unset', () => {
    const base = { API_INTERNAL_URL: 'http://127.0.0.1:4000' };
    expect(parseServerEnv({ ...base, CONTACT_EMAIL: 'hello@example.com' }).CONTACT_EMAIL).toBe(
      'hello@example.com',
    );
    expect(parseServerEnv({ ...base, CONTACT_EMAIL: '' }).CONTACT_EMAIL).toBeUndefined();
    expect(parseServerEnv(base).CONTACT_EMAIL).toBeUndefined();
  });

  it('reads an optional media origin, and refuses one with a path (ADR-0018)', () => {
    const base = { API_INTERNAL_URL: 'http://127.0.0.1:4000' };
    expect(
      parseServerEnv({ ...base, MEDIA_PUBLIC_URL: 'https://media.example.com' }),
    ).toMatchObject({ MEDIA_PUBLIC_URL: 'https://media.example.com' });
    expect(parseServerEnv({ ...base, MEDIA_PUBLIC_URL: '' }).MEDIA_PUBLIC_URL).toBeUndefined();
    // A path or a quote would break the Content Security Policy it goes into.
    for (const value of ['https://media.example.com/x', "https://a.com'; script-src *", 'media']) {
      expect(() => parseServerEnv({ ...base, MEDIA_PUBLIC_URL: value })).toThrow(EnvError);
    }
  });

  it('reads Kumpas’s own optional address, and refuses one with a path (ADR-0017)', () => {
    const base = { API_INTERNAL_URL: 'http://127.0.0.1:4000' };
    expect(parseServerEnv({ ...base, PUBLIC_ORIGIN: 'https://kumpas.example' }).PUBLIC_ORIGIN).toBe(
      'https://kumpas.example',
    );
    expect(parseServerEnv({ ...base, PUBLIC_ORIGIN: '' }).PUBLIC_ORIGIN).toBeUndefined();
    for (const value of ['https://kumpas.example/', 'kumpas.example']) {
      expect(() => parseServerEnv({ ...base, PUBLIC_ORIGIN: value })).toThrow(EnvError);
    }
  });

  it('rejects a contact address that is not an email, without echoing it', () => {
    try {
      parseServerEnv({ API_INTERNAL_URL: 'http://127.0.0.1:4000', CONTACT_EMAIL: 'not-an-email' });
      expect.unreachable();
    } catch (err) {
      expect((err as EnvError).problems).toEqual(['CONTACT_EMAIL: Must be an email address']);
      expect((err as Error).message).not.toContain('not-an-email');
    }
  });
});
