import { randomUUID } from 'node:crypto';
import type { EmailMessage, EmailSender, SendOptions, SentEmail } from './types';

export interface MemorySender extends EmailSender {
  /** Messages sent so far, oldest first. */
  readonly sent: readonly (EmailMessage & SentEmail & SendOptions)[];
  clear(): void;
}

/** Captures messages in memory. For tests only. */
export function createMemorySender(): MemorySender {
  const sent: (EmailMessage & SentEmail & SendOptions)[] = [];
  return {
    sent,
    send(message, options = {}) {
      const id = `memory-${randomUUID()}`;
      sent.push({ ...message, ...options, id });
      return Promise.resolve({ id });
    },
    clear() {
      sent.length = 0;
    },
  };
}
