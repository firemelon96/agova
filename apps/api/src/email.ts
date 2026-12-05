import { join } from 'node:path';
import { createOutboxSender, createResendSender, type EmailSender } from '@agova/notifications';
import type { Env } from './env';

/** Where the development outbox writes messages: `.outbox/` in the working directory. */
export function defaultOutboxDirectory(): string {
  return join(process.cwd(), '.outbox');
}

/**
 * Picks the email transport from validated settings (ADR-0010). parseEnv guarantees that
 * production uses Resend and that Resend has a key.
 */
export function createEmailSender(
  env: Pick<Env, 'EMAIL_TRANSPORT' | 'EMAIL_FROM' | 'RESEND_API_KEY'>,
  outboxDirectory: string = defaultOutboxDirectory(),
): EmailSender {
  if (env.EMAIL_TRANSPORT === 'resend') {
    if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is required for the Resend transport');
    return createResendSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM });
  }
  return createOutboxSender({ directory: outboxDirectory, from: env.EMAIL_FROM });
}
