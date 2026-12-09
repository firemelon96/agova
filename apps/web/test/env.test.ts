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
