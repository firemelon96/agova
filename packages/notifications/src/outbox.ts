import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeReplyTo, senderWithName } from './sender';
import type { EmailMessage, EmailSender, SentEmail } from './types';

export interface OutboxSenderOptions {
  /** Directory for message files. It must be git-ignored (the repository ignores `.outbox/`). */
  directory: string;
  from: string;
}

/**
 * Writes each message to a file instead of sending it. For local development only: messages
 * (including any links they carry) go to a file, never to the logger (ADR-0010).
 */
export function createOutboxSender({ directory, from }: OutboxSenderOptions): EmailSender {
  return {
    async send({ to, subject, text, html, senderName, replyTo }: EmailMessage): Promise<SentEmail> {
      const reply = safeReplyTo(replyTo);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const path = join(directory, `${stamp}-${randomUUID().slice(0, 8)}.txt`);
      const content = [
        `From: ${senderWithName(from, senderName)}`,
        ...(reply ? [`Reply-To: ${reply}`] : []),
        `To: ${to}`,
        `Subject: ${subject}`,
        '',
        text,
        ...(html ? ['', '--- HTML ---', html] : []),
        '',
      ].join('\n');
      await writeFile(path, content, { mode: 0o600 });
      return { id: path };
    },
  };
}
