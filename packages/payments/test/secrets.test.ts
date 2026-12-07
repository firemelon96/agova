import { describe, expect, it } from 'vitest';
import { openSecret, paymentKeysKey, sealSecret, SecretError } from '../src/secrets';

const key = paymentKeysKey('a'.repeat(64));
const plaintext = 'sk_test_abcdefghijklmnopqrstuvwx';

describe('sealSecret and openSecret', () => {
  it('round-trips, and the sealed value does not contain the secret', () => {
    const sealed = sealSecret(key, plaintext, 'org-1:secret-key');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain(plaintext);
    expect(sealed).not.toContain(Buffer.from(plaintext).toString('base64url'));
    expect(openSecret(key, sealed, 'org-1:secret-key')).toBe(plaintext);
  });

  it('uses a new IV each time', () => {
    expect(sealSecret(key, plaintext, 'c')).not.toBe(sealSecret(key, plaintext, 'c'));
  });

  it('refuses another context: another organization, or another column', () => {
    const sealed = sealSecret(key, plaintext, 'org-1:secret-key');
    expect(() => openSecret(key, sealed, 'org-2:secret-key')).toThrow(SecretError);
    expect(() => openSecret(key, sealed, 'org-1:webhook-secret')).toThrow(SecretError);
  });

  it('refuses another key', () => {
    const sealed = sealSecret(key, plaintext, 'c');
    expect(() => openSecret(paymentKeysKey('b'.repeat(64)), sealed, 'c')).toThrow(SecretError);
  });

  it('refuses an altered or malformed value without saying why', () => {
    const sealed = sealSecret(key, plaintext, 'c');
    const parts = sealed.split('.');
    const data = Buffer.from(parts[3]!, 'base64url');
    data[0] = data[0]! ^ 1;
    const altered = [...parts.slice(0, 3), data.toString('base64url')].join('.');
    for (const bad of [altered, 'v2' + sealed.slice(2), 'v1.x.y', '', 'v1.....']) {
      expect(() => openSecret(key, bad, 'c')).toThrow(SecretError);
    }
    try {
      openSecret(key, altered, 'c');
    } catch (err) {
      expect((err as Error).message).toBe('A stored payment secret could not be read.');
    }
  });

  it('derives the same key from the same setting, and a different one otherwise', () => {
    expect(paymentKeysKey('x'.repeat(40)).equals(paymentKeysKey('x'.repeat(40)))).toBe(true);
    expect(paymentKeysKey('x'.repeat(40)).equals(paymentKeysKey('y'.repeat(40)))).toBe(false);
    expect(paymentKeysKey('x'.repeat(40))).toHaveLength(32);
  });
});
