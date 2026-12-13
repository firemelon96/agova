export interface EmailMessage {
  /** A single recipient address. */
  to: string;
  subject: string;
  /** Plain-text body. Always required, so every email reads correctly without HTML. */
  text: string;
  html?: string;
  /**
   * The name shown as the sender, in place of the configured one's: a business's name on its
   * guests' emails. The address stays the configured sender's.
   */
  senderName?: string;
  /** Where replies go, such as the business's contact email. Dropped unless a plain address. */
  replyTo?: string;
}

export interface SentEmail {
  /** Provider message ID (Resend), or the file path (outbox), or a generated ID (memory). */
  id: string;
}

/**
 * Sends one email. Implementations must never include the API key, the recipient, or the body
 * in errors they throw, because callers log errors (ADR-0010).
 */
export interface EmailSender {
  send(message: EmailMessage, options?: SendOptions): Promise<SentEmail>;
}

export interface SendOptions {
  /**
   * The same key sent again within 24 hours sends nothing new (Resend's `Idempotency-Key`, at
   * most 256 characters). Lets a retry after a crash be safe.
   */
  idempotencyKey?: string;
}

export class EmailSendError extends Error {
  constructor(
    message: string,
    /** HTTP status from the provider, when there was a response. */
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'EmailSendError';
  }
}
