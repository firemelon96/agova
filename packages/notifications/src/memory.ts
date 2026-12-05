import { randomUUID } from 'node:crypto';
import type { EmailMessage, EmailSender, SentEmail } from './types';

export interface MemorySender extends EmailSender {
  /** Messages sent so far, oldest first. */
  readonly sent: readonly (EmailMessage & SentEmail)[];
  clear(): void;
}

/** Captures messages in memory. For tests only. */
export function createMemorySender(): MemorySender {
  const sent: (EmailMessage & SentEmail)[] = [];
  return {
    sent,
    send(message) {
      const id = `memory-${randomUUID()}`;
      sent.push({ ...message, id });
      return Promise.resolve({ id });
    },
    clear() {
      sent.length = 0;
    },
  };
}
