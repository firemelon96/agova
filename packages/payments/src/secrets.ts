import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

// Gateway secrets at rest (ADR-0005): AES-256-GCM under a key derived from PAYMENT_KEYS_SECRET.
// Each value is bound to a context (the organization and what the value is), so a ciphertext
// copied into another organization's row, or into another column, does not decrypt.

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** A sealed value could not be opened: wrong key, wrong context, or altered. Never says which. */
export class SecretError extends Error {
  constructor() {
    super('A stored payment secret could not be read.');
    this.name = 'SecretError';
  }
}

/** The 32-byte encryption key from the PAYMENT_KEYS_SECRET setting. */
export function paymentKeysKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'agova', 'agova:payment-keys:v1', 32));
}

/** `v1.<iv>.<tag>.<ciphertext>`, each part base64url. */
export function sealSecret(key: Buffer, plaintext: string, context: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), data]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

export function openSecret(key: Buffer, sealed: string, context: string): string {
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new SecretError();
  const [iv, tag, data] = parts.slice(1).map((part) => Buffer.from(part, 'base64url')) as [
    Buffer,
    Buffer,
    Buffer,
  ];
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new SecretError();
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    throw new SecretError();
  }
}
