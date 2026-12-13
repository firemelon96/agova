import { safeReplyTo, senderWithName } from './sender';
import {
  EmailSendError,
  type EmailMessage,
  type EmailSender,
  type SendOptions,
  type SentEmail,
} from './types';

export const RESEND_EMAILS_URL = 'https://api.resend.com/emails';

export interface ResendSenderOptions {
  /** Resend API key, restricted to sending access. A secret: never log it. */
  apiKey: string;
  /** Sender, e.g. `AGOVA <no-reply@mail.example.com>`, on a domain verified in Resend. */
  from: string;
  /** Request timeout in milliseconds. */
  timeoutMs?: number;
  /** Injected for tests; defaults to the global fetch. */
  fetch?: typeof fetch;
}

/**
 * Sends through Resend's REST API (`POST /emails`) with plain fetch, so no SDK dependency is
 * needed for a single endpoint (ADR-0010).
 */
export function createResendSender({
  apiKey,
  from,
  timeoutMs = 10_000,
  fetch: fetchImpl = fetch,
}: ResendSenderOptions): EmailSender {
  return {
    async send(
      { to, subject, text, html, senderName, replyTo }: EmailMessage,
      { idempotencyKey }: SendOptions = {},
    ): Promise<SentEmail> {
      const reply = safeReplyTo(replyTo);
      let res: Response;
      try {
        res = await fetchImpl(RESEND_EMAILS_URL, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
            ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
          },
          body: JSON.stringify({
            from: senderWithName(from, senderName),
            to: [to],
            subject,
            text,
            ...(html ? { html } : {}),
            ...(reply ? { reply_to: reply } : {}),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const reason =
          err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
            ? 'timed out'
            : 'network error';
        throw new EmailSendError(`Resend request failed: ${reason}`);
      }

      if (!res.ok) {
        // Resend's error body can echo request details; report only the status.
        throw new EmailSendError(`Resend rejected the email (HTTP ${res.status})`, res.status);
      }

      const body: unknown = await res.json().catch(() => null);
      if (
        typeof body !== 'object' ||
        body === null ||
        !('id' in body) ||
        typeof body.id !== 'string'
      ) {
        throw new EmailSendError('Resend returned an unexpected response', res.status);
      }
      return { id: body.id };
    },
  };
}
