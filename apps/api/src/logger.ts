import { pino, type DestinationStream, type Logger } from 'pino';
import type { Env } from './env';

/** Paths that must never appear in logs (security rules: tokens, cookies, passwords). */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  // A webhook's signature: not a secret, but no use in logs (ADR-0005 part 5).
  'req.headers["paymongo-signature"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.token',
  '*.secret',
  // Payment gateway keys and their sealed forms (ADR-0005): defence in depth, nothing logs them.
  '*.secretKey',
  '*.secretKeyCiphertext',
  '*.webhookSecretCiphertext',
];

export function createLogger(env: Pick<Env, 'LOG_LEVEL'>, destination?: DestinationStream): Logger {
  const options = {
    level: env.LOG_LEVEL,
    base: { service: 'api' },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
  };
  return destination ? pino(options, destination) : pino(options);
}
