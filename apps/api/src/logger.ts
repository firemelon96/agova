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

/**
 * Marks a log line whose error was already reported with its request's details (errorHandler),
 * so the logger does not report it twice. A symbol: pino never writes it to the log.
 */
export const REPORTED = Symbol('reported');

/** Where error-level log lines go besides the log (Sentry, PILOT_READINESS D3). */
export type ErrorLogSink = (entry: {
  err: Error | undefined;
  event: string | undefined;
  message: string;
}) => void;

const ERROR_LEVEL = 50;

/**
 * Hands each error-level line to `sink`: its message, its `event` name and its `err` when that is
 * an Error. The line's other fields (ids, emails, amounts) stay in the log only.
 */
function toSink(args: unknown[], sink: ErrorLogSink): void {
  const [first, second] = args;
  if (first instanceof Error) {
    sink({
      err: first,
      event: undefined,
      message: typeof second === 'string' ? second : first.message,
    });
    return;
  }
  if (typeof first === 'string') {
    sink({ err: undefined, event: undefined, message: first });
    return;
  }
  if (typeof first !== 'object' || first === null) return;
  const fields = first as Record<string | symbol, unknown>;
  if (fields[REPORTED] === true) return;
  sink({
    err: fields['err'] instanceof Error ? fields['err'] : undefined,
    event: typeof fields['event'] === 'string' ? fields['event'] : undefined,
    message: typeof second === 'string' ? second : 'Error logged',
  });
}

export function createLogger(
  env: Pick<Env, 'LOG_LEVEL'>,
  destination?: DestinationStream,
  sink?: ErrorLogSink,
): Logger {
  const options = {
    level: env.LOG_LEVEL,
    base: { service: 'api' },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    ...(sink
      ? {
          hooks: {
            logMethod(
              this: Logger,
              args: Parameters<Logger['error']>,
              method: Logger['error'],
              level: number,
            ) {
              if (level >= ERROR_LEVEL) {
                try {
                  toSink(args, sink);
                } catch {
                  // Reporting never stops a line being logged.
                }
              }
              method.apply(this, args);
            },
          },
        }
      : {}),
  };
  return destination ? pino(options, destination) : pino(options);
}
